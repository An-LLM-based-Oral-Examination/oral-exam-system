import { StrictMode } from 'react'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ExaminationOfficerExamDetailPage } from '../ExaminationOfficerExamDetailPage'
import { ExaminationOfficerDlqPage } from '../ExaminationOfficerDlqPage'
import { BatchShiftCreatorModal } from '@/components/examination-officer/BatchShiftCreatorModal'
import { officialExamService } from '@/services/officialExam.service'
import { examPreparationService } from '@/services/examPreparation.service'
import { deadLetterQueueService } from '@/services/deadLetterQueue.service'

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getSessions: vi.fn(),
    getShifts: vi.fn(),
    getExamSets: vi.fn(),
    getEnrollmentEstimate: vi.fn(),
    getSessionCandidates: vi.fn(),
    assignTicket: vi.fn(),
    deleteTicket: vi.fn(),
    distributeShiftTickets: vi.fn(),
    publishShift: vi.fn(),
    updateShift: vi.fn(),
    updateShiftStatus: vi.fn(),
    cancelShiftForSystemFault: vi.fn(),
    deleteShift: vi.fn(),
    unpublishShift: vi.fn(),
  },
}))

vi.mock('@/services/proctor.service', () => ({
  proctorService: {
    getShiftAttendance: vi.fn(),
  },
}))

vi.mock('@/services/examPreparation.service', () => ({
  examPreparationService: {
    list: vi.fn(),
    request: vi.fn(),
  },
}))

vi.mock('@/services/course.service', () => ({
  courseService: {
    getCourseLecturers: vi.fn().mockResolvedValue([]),
    getShiftStaffCandidates: vi.fn().mockResolvedValue({
      proctors: [],
      examiners: [],
      departmentHeadIds: [],
    }),
  },
}))

vi.mock('@/services/deadLetterQueue.service', () => ({
  deadLetterQueueService: {
    listForExaminationOfficer: vi.fn(),
    replayForExaminationOfficer: vi.fn(),
    resolveForExaminationOfficer: vi.fn(),
  },
}))

const handedOverExamSet = {
  id: 'set-handed-1',
  courseId: 'course-1',
  sessionId: 'session-1',
  setCode: 'BANK-PRN231-01',
  title: 'Bộ đề chuẩn 01',
  status: 'HANDED_OVER',
  isHandedOver: true,
  isSampleSet: false,
  questionCount: 4,
}

const activeScheduledShift = {
  id: 'shift-active-1',
  sessionId: 'session-1',
  shiftName: 'Ca 1',
  roomLab: 'LAB-301',
  startTime: '2099-11-20T08:00:00.000Z',
  endTime: '2099-11-20T09:30:00.000Z',
  proctorUserId: 'proctor-1',
  examinerUserId: 'examiner-1',
  examinerName: 'Giám khảo 1',
  proctorName: 'Giám thị 1',
  status: 'scheduled',
  isExamPublished: false,
  maxSeats: 24,
}

describe('EO Design-System Dialogs (zero window.confirm / window.prompt)', () => {
  const originalScrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')
  const scrollIntoView = vi.fn()
  beforeAll(() => {
    // JSDOM has no layout/scrolling; Chrome E2E checks actual alert visibility.
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView })
  })
  afterAll(() => {
    if (originalScrollIntoView) Object.defineProperty(Element.prototype, 'scrollIntoView', originalScrollIntoView)
    else Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
  })
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(examPreparationService.list).mockResolvedValue([])
    vi.mocked(officialExamService.getEnrollmentEstimate).mockResolvedValue(null as never)
  })

  it('uses ConfirmDialog instead of window.confirm to publish a shift in ExaminationOfficerExamDetailPage', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-1',
        courseId: 'course-1',
        title: 'PRN231 · FE',
        examDate: '2099-11-20',
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 60,
        status: 'scheduled',
      },
    ])
    const soonStartIso = new Date(Date.now() + 10 * 60_000).toISOString()
    const soonEndIso = new Date(Date.now() + 100 * 60_000).toISOString()
    vi.mocked(officialExamService.getShifts)
      .mockResolvedValueOnce([
        {
          id: 'shift-1',
          sessionId: 'session-1',
          shiftName: 'Ca 1',
          roomLab: 'LAB-301',
          startTime: soonStartIso,
          endTime: soonEndIso,
          proctorUserId: 'proctor-1',
          examinerUserId: 'examiner-1',
          examinerName: 'Giám khảo 1',
          proctorName: 'Giám thị 1',
          status: 'scheduled',
          isExamPublished: false,
          assignedTicketsCount: 2,
          maxSeats: 24,
        },
      ])
      .mockResolvedValue([
        {
          id: 'shift-1',
          sessionId: 'session-1',
          shiftName: 'Ca 1',
          roomLab: 'LAB-301',
          startTime: soonStartIso,
          endTime: soonEndIso,
          proctorUserId: 'proctor-1',
          examinerUserId: 'examiner-1',
          examinerName: 'Giám khảo 1',
          proctorName: 'Giám thị 1',
          status: 'scheduled',
          isExamPublished: true,
          assignedTicketsCount: 2,
          maxSeats: 24,
        },
      ])
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([
      handedOverExamSet as never,
      { ...handedOverExamSet, id: 'set-2', code: 'PRN231-02' } as never,
    ])
    vi.mocked(officialExamService.publishShift).mockResolvedValue({
      success: true,
      shiftId: 'shift-1',
      message: 'Đã xuất bản đề thi.',
    })

    render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-1']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(
      await screen.findByRole('tab', { name: /Phân bổ & Phát đề/i }, { timeout: 3000 }),
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Mở đề thi' }, { timeout: 3000 }))
    expect(confirmSpy).not.toHaveBeenCalled()
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận mở đề' }))
    await waitFor(() => expect(officialExamService.publishShift).toHaveBeenCalledWith('shift-1'))
    expect(await screen.findByText('Đề đã mở')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Mở đề thi' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: /Giám sát & Công bố/i }))
    expect(await screen.findByRole('button', { name: 'Bắt đầu ca' })).toBeEnabled()
    expect(screen.getAllByText('Đã lên lịch').length).toBeGreaterThan(0)
    expect(screen.queryByText('PUBLISHED')).not.toBeInTheDocument()
    confirmSpy.mockRestore()
  })

  it('uses FormDialog with inline >=5 char validation instead of window.prompt in ExaminationOfficerDlqPage', async () => {
    const promptSpy = vi.spyOn(window, 'prompt')
    vi.mocked(deadLetterQueueService.listForExaminationOfficer).mockResolvedValue([
      {
        id: 'dlq-1',
        flowType: 'OFFICIAL_EXAM',
        taskType: 'OFFICIAL_GRADING',
        payloadJson: '{"ticketId":"ticket-1"}',
        status: 'pending',
        retryCount: 3,
        errorMessage: 'Gemini timeout after 3 retries',
        createdAt: '2026-11-20T08:30:00.000Z',
        resolvedAt: null,
      },
    ])
    vi.mocked(deadLetterQueueService.resolveForExaminationOfficer).mockResolvedValue({
      id: 'dlq-1',
      dlqId: 'dlq-1',
      status: 'resolved',
      message: 'Đã đánh dấu xử lý.',
    })

    render(<ExaminationOfficerDlqPage />)

    fireEvent.click(await screen.findByRole('button', { name: 'Xử lý' }, { timeout: 3000 }))
    expect(promptSpy).not.toHaveBeenCalled()
    expect(await screen.findByRole('dialog')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(/Ghi chú xử lý/), { target: { value: 'abc' } })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận đã xử lý' }))
    expect(await screen.findByText('Ghi chú xử lý cần ít nhất 5 ký tự.')).toBeInTheDocument()
    expect(deadLetterQueueService.resolveForExaminationOfficer).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText(/Ghi chú xử lý/), {
      target: { value: 'Giám khảo đã chấm thủ công bằng chứng âm thanh.' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận đã xử lý' }))

    await waitFor(() =>
      expect(deadLetterQueueService.resolveForExaminationOfficer).toHaveBeenCalledWith(
        'dlq-1',
        'Giám khảo đã chấm thủ công bằng chứng âm thanh.',
      ),
    )
    promptSpy.mockRestore()
  })

  it('uses exact backend DLQ status filters (pending, resolved, abandoned, all) in ExaminationOfficerDlqPage', async () => {
    vi.mocked(deadLetterQueueService.listForExaminationOfficer).mockResolvedValue([])

    render(<ExaminationOfficerDlqPage />)

    const tabsNav = await screen.findByRole(
      'tablist',
      { name: 'Lọc trạng thái bài chấm' },
      { timeout: 3000 },
    )
    const tabs = within(tabsNav).getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent?.replace(/\d+/g, '').trim())).toEqual([
      'Chờ xử lý',
      'Đã xử lý',
      'Cần can thiệp',
      'Tất cả',
    ])

    await waitFor(() =>
      expect(deadLetterQueueService.listForExaminationOfficer).toHaveBeenCalledWith(),
    )

    const abandonedBtn = within(tabsNav).getByRole('tab', { name: /Cần can thiệp/ })
    fireEvent.click(abandonedBtn)
    expect(abandonedBtn).toHaveAttribute('aria-selected', 'true')

    const allBtn = within(tabsNav).getByRole('tab', { name: /Tất cả/ })
    fireEvent.click(allBtn)
    expect(allBtn).toHaveAttribute('aria-selected', 'true')
  })

  it('wires CandidateRosterImportPanel and lets EO submit RequestExamPreparation from ExaminationOfficerExamDetailPage', async () => {
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-1',
        courseId: 'course-1',
        title: 'PRN231 · FE',
        examDate: '2099-11-20',
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 60,
        status: 'scheduled',
      },
    ])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([activeScheduledShift])
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([])
    vi.mocked(examPreparationService.request).mockResolvedValue({
      id: 'prep-1',
      sessionId: 'session-1',
      requiredSetCount: 4,
      deadline: '2099-11-18T10:00:00.000Z',
    })

    render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-1']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    // Default Step 1 (DSSV dự thi) displays CandidateRosterImportPanel
    expect(
      await screen.findByText(/Danh sách thí sinh dự thi/i, {}, { timeout: 3000 }),
    ).toBeInTheDocument()

    // Switch to Step 3 (Yêu cầu & Nhận đề) to submit RequestExamPreparation
    fireEvent.click(screen.getByRole('tab', { name: /Yêu cầu & Nhận đề/i }))
    fireEvent.click(
      await screen.findByRole('button', { name: /Yêu cầu chuẩn bị đề/i }, { timeout: 3000 }),
    )
    expect(await screen.findByRole('dialog')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(/Số bộ đề cần chuẩn bị/), { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: /Gửi yêu cầu cho Trưởng BM/i }))
    expect(
      await screen.findByText('Số bộ đề cần chuẩn bị phải là số nguyên lớn hơn 0.'),
    ).toBeInTheDocument()
    expect(examPreparationService.request).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText(/Số bộ đề cần chuẩn bị/), { target: { value: '4' } })
    fireEvent.change(screen.getByLabelText(/Hạn bàn giao bộ đề/), {
      target: { value: '2099-11-18T17:00' },
    })
    fireEvent.change(screen.getByLabelText(/Ghi chú cho Trưởng Bộ môn/), {
      target: { value: 'Chuẩn bị 4 bộ đề cho 2 phòng thi.' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Gửi yêu cầu cho Trưởng BM/i }))

    await waitFor(() =>
      expect(examPreparationService.request).toHaveBeenCalledWith(
        'session-1',
        expect.objectContaining({
          requiredSetCount: 4,
          notes: 'Chuẩn bị 4 bộ đề cho 2 phòng thi.',
        }),
      ),
    )
  })

  it('validates null proctor/examiner in shift edit modal instead of submitting empty strings', async () => {
    const { courseService } = await import('@/services/course.service')
    vi.mocked(courseService.getShiftStaffCandidates).mockResolvedValue({
      proctors: [
        { userId: 'proctor-uuid-1', fullName: 'Giám thị A', detail: 'gt.a@fe.edu.vn' },
      ],
      examiners: [
        { userId: 'examiner-uuid-1', fullName: 'Giám khảo B', detail: 'gk.b@fe.edu.vn' },
      ],
      departmentHeadIds: [],
    })
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-1',
        courseId: 'course-1',
        title: 'PRN231 · FE',
        examDate: '2099-11-20',
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 60,
        status: 'scheduled',
      },
    ])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([
      {
        id: 'shift-null-staff',
        sessionId: 'session-1',
        shiftName: 'Ca 1',
        roomLab: 'LAB-301',
        startTime: '2099-11-20T08:00:00.000Z',
        endTime: '2099-11-20T09:30:00.000Z',
        proctorUserId: null,
        examinerUserId: null,
        proctorName: null,
        examinerName: null,
        status: 'scheduled',
        isExamPublished: false,
        maxSeats: 24,
      },
    ])
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([])
    vi.mocked(officialExamService.updateShift).mockResolvedValue(undefined)

    render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-1']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(
      await screen.findByRole('tab', { name: /Tạo Ca & Phòng/i }, { timeout: 3000 }),
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Chỉnh sửa phòng và lịch' }, { timeout: 3000 }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()

    // Attempt to save while proctor/examiner are null -> blocked client-side, never sends ""
    fireEvent.click(screen.getByRole('button', { name: 'Lưu cập nhật phòng' }))
    expect(
      await screen.findByText('Vui lòng chọn Giám thị cho ca thi trước khi lưu.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveFocus()
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
    expect(officialExamService.updateShift).not.toHaveBeenCalled()

    // Select proctor only -> still requires examiner
    fireEvent.click(screen.getByRole('button', { name: 'Giám thị' }))
    fireEvent.click(screen.getByRole('option', { name: /Giám thị A/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Lưu cập nhật phòng' }))
    expect(
      await screen.findByText('Vui lòng chọn Giám khảo cho ca thi trước khi lưu.'),
    ).toBeInTheDocument()
    expect(officialExamService.updateShift).not.toHaveBeenCalled()

    // Select examiner -> submits cleanly with valid staff IDs and updated shift times
    fireEvent.change(screen.getByLabelText('Bắt đầu *'), {
      target: { value: '2099-11-20T10:00' },
    })
    fireEvent.change(screen.getByLabelText('Kết thúc *'), {
      target: { value: '2099-11-20T11:30' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Giám khảo' }))
    fireEvent.click(screen.getByRole('option', { name: /Giám khảo B/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Lưu cập nhật phòng' }))

    await waitFor(() =>
      expect(officialExamService.updateShift).toHaveBeenCalledWith(
        'shift-null-staff',
        expect.objectContaining({
          shiftName: 'Ca 1',
          roomLab: 'LAB-301',
          startTime: new Date('2099-11-20T10:00').toISOString(),
          endTime: new Date('2099-11-20T11:30').toISOString(),
          proctorUserId: 'proctor-uuid-1',
          examinerUserId: 'examiner-uuid-1',
          maxSeats: 24,
        }),
      ),
    )
  })

  it('defaults requiredSetCount in RequestExamPreparationDialog from max students per room (active shifts maxSeats or balanced students/room)', async () => {
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-1',
        courseId: 'course-1',
        title: 'PRN231 · FE',
        examDate: '2099-11-20',
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 60,
        status: 'scheduled',
      },
    ])
    vi.mocked(officialExamService.getShifts).mockResolvedValueOnce([
      { ...activeScheduledShift, maxSeats: 24 },
    ])
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([])
    vi.mocked(officialExamService.getEnrollmentEstimate).mockResolvedValueOnce({
      sessionId: 'session-1',
      courseId: 'course-1',
      courseCode: 'PRN231',
      courseName: 'PRN231',
      semesterId: 'sem-1',
      semesterCode: 'FA26',
      examAttemptType: 'FE',
      candidateSource: 'imported',
      hasImportedCandidates: true,
      importedCandidateCount: 24,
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

    const { unmount } = render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-1?step=3']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(
      await screen.findByRole('button', { name: /Yêu cầu chuẩn bị đề/i }, { timeout: 3000 }),
    )
    expect(await screen.findByLabelText(/Số bộ đề cần chuẩn bị/)).toHaveValue(24)
    unmount()

    vi.mocked(officialExamService.getShifts).mockResolvedValueOnce([
      {
        id: 'shift-r1',
        sessionId: 'session-1',
        shiftName: 'Ca 1 - Phòng 101',
        roomLab: 'Phòng 101',
        startTime: '2099-11-20T08:00:00Z',
        endTime: '2099-11-20T09:00:00Z',
        proctorUserId: 'proctor-1',
        proctorName: 'Giám thị 1',
        examinerUserId: 'examiner-1',
        examinerName: 'Giám khảo 1',
        maxSeats: 14,
        status: 'scheduled',
        isExamPublished: false,
      },
      {
        id: 'shift-r2',
        sessionId: 'session-1',
        shiftName: 'Ca 1 - Phòng 102',
        roomLab: 'Phòng 102',
        startTime: '2099-11-20T08:00:00Z',
        endTime: '2099-11-20T09:00:00Z',
        proctorUserId: 'proctor-2',
        proctorName: 'Giám thị 2',
        examinerUserId: 'examiner-2',
        examinerName: 'Giám khảo 2',
        maxSeats: 13,
        status: 'scheduled',
        isExamPublished: false,
      },
    ])
    vi.mocked(officialExamService.getEnrollmentEstimate).mockResolvedValueOnce({
      sessionId: 'session-1',
      courseId: 'course-1',
      courseCode: 'PRN231',
      courseName: 'PRN231',
      semesterId: 'sem-1',
      semesterCode: 'FA26',
      examAttemptType: 'FE',
      candidateSource: 'imported',
      hasImportedCandidates: true,
      importedCandidateCount: 27,
      semesterEnrolledCount: 27,
      eligibleStudentCount: 27,
      allocatedStudentCount: 27,
      unallocatedStudentCount: 0,
      maxStudentsPerRoom: 24,
      recommendedTotalRooms: 2,
      recommendedAdditionalRooms: 0,
      currentShiftRoomCount: 2,
      currentTotalCapacity: 27,
      currentAvailableSeats: 0,
      handedOverExamSetCount: 0,
    })

    const secondRender = render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-1?step=3']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(
      await screen.findByRole('button', { name: /Yêu cầu chuẩn bị đề/i }, { timeout: 3000 }),
    )
    expect(await screen.findByLabelText(/Số bộ đề cần chuẩn bị/)).toHaveValue(14)
    secondRender.unmount()

    vi.mocked(officialExamService.getShifts).mockResolvedValueOnce([
      { ...activeScheduledShift, maxSeats: 10 },
    ])
    vi.mocked(officialExamService.getEnrollmentEstimate).mockResolvedValueOnce({
      sessionId: 'session-1',
      courseId: 'course-1',
      courseCode: 'PRN231',
      courseName: 'PRN231',
      semesterId: 'sem-1',
      semesterCode: 'FA26',
      examAttemptType: 'FE',
      candidateSource: 'imported',
      hasImportedCandidates: true,
      importedCandidateCount: 10,
      semesterEnrolledCount: 10,
      eligibleStudentCount: 10,
      allocatedStudentCount: 0,
      unallocatedStudentCount: 10,
      maxStudentsPerRoom: 24,
      recommendedTotalRooms: 1,
      recommendedAdditionalRooms: 1,
      currentShiftRoomCount: 0,
      currentTotalCapacity: 0,
      currentAvailableSeats: 0,
      handedOverExamSetCount: 0,
    })

    const thirdRender = render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-1?step=3']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(
      await screen.findByRole('button', { name: /Yêu cầu chuẩn bị đề/i }, { timeout: 3000 }),
    )
    expect(await screen.findByLabelText(/Số bộ đề cần chuẩn bị/)).toHaveValue(10)
    thirdRender.unmount()

    // Early preparation request: even with 0 active shifts, Step 3 request button stays enabled and defaults cleanly
    vi.mocked(officialExamService.getShifts).mockResolvedValueOnce([])
    vi.mocked(officialExamService.getEnrollmentEstimate).mockResolvedValueOnce(null as never)
    render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-1?step=3']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )
    const earlyRequestBtn = await screen.findByRole(
      'button',
      { name: /Yêu cầu chuẩn bị đề/i },
      { timeout: 3000 },
    )
    expect(earlyRequestBtn).toBeEnabled()
    fireEvent.click(earlyRequestBtn)
    expect(await screen.findByLabelText(/Số bộ đề cần chuẩn bị/)).toHaveValue(24)
  })

  async function renderRoomCountModal() {
    render(
      <BatchShiftCreatorModal
        open
        sessionId="session-1"
        defaultExamDate="2026-11-20"
        recommendedRooms={1}
        proctors={[{ userId: 'proctor-1', fullName: 'Giám thị 1', detail: 'gt1@fe.edu.vn' }]}
        examiners={[{ userId: 'examiner-1', fullName: 'Giám khảo 1', detail: 'gk1@fe.edu.vn' }]}
        onClose={vi.fn()}
        onCreated={vi.fn()}
      />,
    )

    return (await screen.findByLabelText('Số lượng phòng')) as HTMLInputElement
  }

  it('preserves multi-digit room input, restores an empty value on blur, and synchronizes presets', async () => {
    const input = await renderRoomCountModal()
    expect(input.value).toBe('1')

    fireEvent.change(input, { target: { value: '' } })
    expect(input.value).toBe('')

    fireEvent.change(input, { target: { value: '1' } })
    expect(input.value).toBe('1')
    expect(screen.getAllByLabelText(/^Tên phòng \d+$/)).toHaveLength(1)
    fireEvent.change(input, { target: { value: '15' } })
    expect(input.value).toBe('15')
    expect(screen.getAllByLabelText(/^Tên phòng \d+$/)).toHaveLength(15)
    expect(screen.getByRole('button', { name: 'Tạo Ca 1 và 15 phòng' })).toBeInTheDocument()

    // Empty blur restores current valid room count
    fireEvent.change(input, { target: { value: '' } })
    expect(input.value).toBe('')
    fireEvent.blur(input)
    expect(input.value).toBe('15')
    expect(screen.getAllByLabelText(/^Tên phòng \d+$/)).toHaveLength(15)

    // Preset button synchronizes draft input state
    fireEvent.click(screen.getByRole('button', { name: '3' }))
    expect(input.value).toBe('3')
    expect(screen.getAllByLabelText(/^Tên phòng \d+$/)).toHaveLength(3)
  })

  it('locks the selected ca name and time when adding a room to an existing ca', async () => {
    render(
      <BatchShiftCreatorModal
        open
        sessionId="session-1"
        recommendedRooms={4}
        selectedGroup={{
          key: JSON.stringify(['ca 3', '2099-11-20T08:00:00.000Z', '2099-11-20T09:00:00.000Z']),
          name: 'Ca 3',
          startTime: '2099-11-20T08:00:00.000Z',
          endTime: '2099-11-20T09:00:00.000Z',
        }}
        proctors={[{ userId: 'proctor-1', fullName: 'Giám thị 1', detail: 'gt1@fe.edu.vn' }]}
        examiners={[{ userId: 'examiner-1', fullName: 'Giám khảo 1', detail: 'gk1@fe.edu.vn' }]}
        onClose={vi.fn()}
        onCreated={vi.fn()}
      />,
    )

    expect(await screen.findByRole('heading', { name: 'Thêm phòng vào Ca 3' })).toBeInTheDocument()
    expect(screen.getByLabelText('Tên ca thi')).toHaveValue('Ca 3')
    expect(screen.getByLabelText('Tên ca thi')).toHaveAttribute('readonly')
    expect(screen.getByLabelText('Giờ bắt đầu nhóm ca')).toBeDisabled()
    expect(screen.getByLabelText('Giờ kết thúc nhóm ca')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Thêm 1 phòng vào Ca 3' })).toBeInTheDocument()
  })

  it.each([
    ['75', '50', 50],
    ['0', '1', 1],
  ] as const)('clamps room count %s to %s only on blur', async (draft, normalized, count) => {
    const input = await renderRoomCountModal()
    fireEvent.click(screen.getByRole('button', { name: '3' }))
    expect(input.value).toBe('3')
    fireEvent.change(input, { target: { value: draft } })
    expect(input.value).toBe(draft)
    expect(screen.getAllByLabelText(/^Tên phòng \d+$/)).toHaveLength(3)
    fireEvent.blur(input)
    expect(input.value).toBe(normalized)
    expect(screen.getAllByLabelText(/^Tên phòng \d+$/)).toHaveLength(count)
  })

  it('M4-8 & Step 4 streamlining: lets EO distribute exam sets directly in Step 4, omits duplicate BYOD button, avoids duplicate Phòng prefix, and reloads after updateShiftStatus', async () => {
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-1',
        courseId: 'course-1',
        title: 'PRN231 · FE',
        examDate: '2099-11-20',
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 60,
        status: 'scheduled',
      },
    ])
    vi.mocked(officialExamService.getShifts)
      .mockResolvedValueOnce([
        {
          id: 'shift-1',
          sessionId: 'session-1',
          shiftName: 'Ca 1 - Phòng 101',
          roomLab: 'Phòng 101',
          startTime: '2099-11-20T08:00:00.000Z',
          endTime: '2099-11-20T09:30:00.000Z',
          proctorUserId: 'proctor-1',
          examinerUserId: 'examiner-1',
          examinerName: 'Giám khảo 1',
          proctorName: 'Giám thị 1',
          status: 'scheduled',
          isExamPublished: false,
          assignedTicketsCount: 2,
          maxSeats: 24,
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 'shift-1',
          sessionId: 'session-1',
          shiftName: 'Ca 1 - Phòng 101',
          roomLab: 'Phòng 101',
          startTime: '2099-11-20T08:00:00.000Z',
          endTime: '2099-11-20T09:30:00.000Z',
          proctorUserId: 'proctor-1',
          examinerUserId: 'examiner-1',
          examinerName: 'Giám khảo 1',
          proctorName: 'Giám thị 1',
          status: 'scheduled',
          isExamPublished: false,
          assignedTicketsCount: 2,
          maxSeats: 24,
        },
      ])
      .mockResolvedValue([
        {
          id: 'shift-1',
          sessionId: 'session-1',
          shiftName: 'Ca 1 - Phòng 101',
          roomLab: 'Phòng 101',
          startTime: '2099-11-20T08:00:00.000Z',
          endTime: '2099-11-20T09:30:00.000Z',
          proctorUserId: 'proctor-1',
          examinerUserId: 'examiner-1',
          examinerName: 'Giám khảo 1',
          proctorName: 'Giám thị 1',
          status: 'cancelled',
          isExamPublished: false,
          assignedTicketsCount: 0,
          maxSeats: 24,
        },
      ])
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([
      handedOverExamSet as never,
      { ...handedOverExamSet, id: 'set-handed-2', setCode: 'BANK-PRN231-02' } as never,
    ])
    vi.mocked(officialExamService.distributeShiftTickets).mockResolvedValue({
      shiftId: 'shift-1',
      totalDistributed: 2,
      message: 'Đã phát bộ đề không trùng cho 2 thí sinh.',
      distributedTickets: [],
    })
    vi.mocked(officialExamService.updateShiftStatus).mockResolvedValue({
      id: 'shift-1',
      sessionId: 'session-1',
      shiftName: 'Ca 1 - Phòng 101',
      roomLab: 'Phòng 101',
      startTime: '2099-11-20T08:00:00.000Z',
      endTime: '2099-11-20T09:30:00.000Z',
      proctorUserId: 'proctor-1',
      examinerUserId: 'examiner-1',
      examinerName: 'Giám khảo 1',
      proctorName: 'Giám thị 1',
      status: 'cancelled',
    })

    render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-1']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(
      await screen.findByRole('tab', { name: /Phân bổ & Phát đề/i }, { timeout: 3000 }),
    )
    // Duplicate BYOD modal button is removed in favor of Giám sát trực tiếp; no "Phòng Phòng 101"
    expect(await screen.findByRole('button', { name: 'Phát bộ đề' }, { timeout: 3000 })).toBeEnabled()
    expect(screen.queryByRole('button', { name: /Thiết bị dự thi/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/Phòng Phòng 101/i)).not.toBeInTheDocument()

    // Distribute exam sets right inside Step 4
    fireEvent.click(screen.getByRole('button', { name: 'Phát bộ đề' }))
    await waitFor(() =>
      expect(officialExamService.distributeShiftTickets).toHaveBeenCalledWith('shift-1'),
    )
    await waitFor(() => expect(officialExamService.getShifts).toHaveBeenCalledTimes(2))

    // Step 5 combines shift monitoring, status control, and grade publication
    fireEvent.click(screen.getByRole('tab', { name: /Giám sát & Công bố/i }))
    expect(await screen.findAllByText('Phòng 101')).not.toHaveLength(0)
    expect(screen.queryByRole('button', { name: /Thiết bị dự thi/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/Phòng Phòng 101/i)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Đổi trạng thái' }))
    fireEvent.change(await screen.findByLabelText(/Trạng thái mới/i), {
      target: { value: 'cancelled' },
    })
    fireEvent.change(await screen.findByLabelText(/Lý do hủy phòng/i), {
      target: { value: 'Hủy phòng để dồn ca' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Cập nhật trạng thái' }))

    await waitFor(() =>
      expect(officialExamService.updateShiftStatus).toHaveBeenCalledWith(
        'shift-1',
        'cancelled',
        'Hủy phòng để dồn ca',
      ),
    )
    await waitFor(() => expect(officialExamService.getShifts).toHaveBeenCalledTimes(3))
    expect((await screen.findAllByText('Đã hủy')).length).toBeGreaterThan(0)
    // Cancelled shift hides mutation buttons and leaves only Giám sát trực tiếp
    expect(screen.queryByRole('button', { name: 'Phát bộ đề' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Đổi trạng thái' })).not.toBeInTheDocument()

    // Cancelled rooms are available only through history and cannot publish grades.
    fireEvent.click(await screen.findByText('Xem lịch sử'))
    expect(screen.getByRole('link', { name: 'Xem chi tiết phòng thi' })).toHaveAttribute(
      'href', '/examination-officer/monitor/shift-1',
    )
    expect(screen.queryByRole('link', { name: /Công bố điểm/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Công bố điểm/i })).not.toBeInTheDocument()
  })

  it('requires a 15-character incident record before using the system-fault room cancellation flow', async () => {
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-system-fault',
        courseId: 'course-1',
        title: 'PRN231 · FE',
        examDate: '2099-11-20',
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 60,
        status: 'scheduled',
      },
    ])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([
      {
        ...activeScheduledShift,
        id: 'shift-system-fault',
        sessionId: 'session-system-fault',
        assignedTicketsCount: 2,
      },
    ])
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([handedOverExamSet as never])
    vi.mocked(officialExamService.cancelShiftForSystemFault).mockResolvedValue({
      ...activeScheduledShift,
      id: 'shift-system-fault',
      sessionId: 'session-system-fault',
      status: 'cancelled',
    } as never)

    render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-system-fault?step=2']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('button', { name: /Thao tác khác tại/ }))
    fireEvent.click(
      await screen.findByRole('button', { name: 'Hủy do sự cố hệ thống' }, { timeout: 3000 }),
    )
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/trả thí sinh về danh sách chờ/)).toBeInTheDocument()
    const record = within(dialog).getByLabelText('Biên bản sự cố *')
    fireEvent.change(record, { target: { value: 'Sự cố mạng diện rộng tại phòng thi.' } })
    expect(within(dialog).getByRole('button', { name: 'Xác nhận hủy do sự cố' })).toBeEnabled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận hủy do sự cố' }))

    await waitFor(() =>
      expect(officialExamService.cancelShiftForSystemFault).toHaveBeenCalledWith(
        'shift-system-fault',
        'Sự cố mạng diện rộng tại phòng thi.',
      ),
    )
  })

  it('starts and ends a shift in Step 5 and shows progress until grading is finalized', async () => {
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-1',
        courseId: 'course-1',
        title: 'PRN231 · FE',
        examDate: '2099-11-20',
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 60,
        status: 'scheduled',
      },
    ])
    const soonStartIso = new Date(Date.now() + 10 * 60_000).toISOString()
    const soonEndIso = new Date(Date.now() + 100 * 60_000).toISOString()
    vi.mocked(officialExamService.getShifts)
      .mockResolvedValueOnce([
        {
          id: 'shift-quick-1',
          sessionId: 'session-1',
          shiftName: 'Ca 1 - Phòng 101',
          roomLab: 'Phòng 101',
          startTime: soonStartIso,
          endTime: soonEndIso,
          proctorUserId: 'proctor-1',
          examinerUserId: 'examiner-1',
          examinerName: 'Giám khảo 1',
          proctorName: 'Giám thị 1',
          status: 'scheduled',
          isExamPublished: true,
          assignedTicketsCount: 14,
          maxSeats: 14,
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 'shift-quick-1',
          sessionId: 'session-1',
          shiftName: 'Ca 1 - Phòng 101',
          roomLab: 'Phòng 101',
          startTime: soonStartIso,
          endTime: soonEndIso,
          proctorUserId: 'proctor-1',
          examinerUserId: 'examiner-1',
          examinerName: 'Giám khảo 1',
          proctorName: 'Giám thị 1',
          status: 'in_progress',
          isExamPublished: true,
          assignedTicketsCount: 14,
          maxSeats: 14,
        },
      ])
      .mockResolvedValue([
        {
          id: 'shift-quick-1',
          sessionId: 'session-1',
          shiftName: 'Ca 1 - Phòng 101',
          roomLab: 'Phòng 101',
          startTime: soonStartIso,
          endTime: soonEndIso,
          proctorUserId: 'proctor-1',
          examinerUserId: 'examiner-1',
          examinerName: 'Giám khảo 1',
          proctorName: 'Giám thị 1',
          status: 'completed',
          isExamPublished: true,
          assignedTicketsCount: 14,
          maxSeats: 14,
        },
      ])
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([])
    vi.mocked(officialExamService.updateShiftStatus)
      .mockResolvedValueOnce({
        id: 'shift-quick-1',
        sessionId: 'session-1',
        shiftName: 'Ca 1 - Phòng 101',
        roomLab: 'Phòng 101',
        startTime: '2099-11-20T08:00:00.000Z',
        endTime: '2099-11-20T09:30:00.000Z',
        proctorUserId: 'proctor-1',
        examinerUserId: 'examiner-1',
        examinerName: 'Giám khảo 1',
        proctorName: 'Giám thị 1',
        status: 'in_progress',
      })
      .mockResolvedValueOnce({
        id: 'shift-quick-1',
        sessionId: 'session-1',
        shiftName: 'Ca 1 - Phòng 101',
        roomLab: 'Phòng 101',
        startTime: '2099-11-20T08:00:00.000Z',
        endTime: '2099-11-20T09:30:00.000Z',
        proctorUserId: 'proctor-1',
        examinerUserId: 'examiner-1',
        examinerName: 'Giám khảo 1',
        proctorName: 'Giám thị 1',
        status: 'completed',
      })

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

    fireEvent.click(await screen.findByRole('button', { name: 'Bắt đầu ca' }, { timeout: 3000 }))
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận bắt đầu ca' }))

    await waitFor(() =>
      expect(officialExamService.updateShiftStatus).toHaveBeenCalledWith(
        'shift-quick-1',
        'in_progress',
      ),
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Kết thúc ca' }, { timeout: 3000 }))
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận kết thúc ca' }))

    await waitFor(() =>
      expect(officialExamService.updateShiftStatus).toHaveBeenCalledWith(
        'shift-quick-1',
        'completed',
      ),
    )
    expect((await screen.findAllByText('Đã kết thúc')).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: 'Kết thúc ca' })).not.toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'Xem tiến độ' })).toHaveAttribute(
      'href',
      '/examination-officer/grades/shift-quick-1',
    )
    expect(screen.queryByRole('link', { name: /Công bố điểm/i })).not.toBeInTheDocument()
  })

  it('BatchShiftCreatorModal auto-fills available staff on mount, keeps autoFillStaff pure under React.StrictMode, avoids cross-shift busy staff, and accepts 1..40 seats', async () => {
    render(
      <StrictMode>
        <BatchShiftCreatorModal
          open
          sessionId="session-1"
          defaultExamDate="2026-11-20"
          recommendedRooms={2}
          proctors={[
            { userId: 'proctor-1', fullName: 'Giám thị 1', detail: 'gt1@fe.edu.vn' },
            { userId: 'proctor-2', fullName: 'Giám thị 2', detail: 'gt2@fe.edu.vn' },
          ]}
          examiners={[
            { userId: 'examiner-1', fullName: 'Giám khảo 1', detail: 'gk1@fe.edu.vn' },
          ]}
          existingShifts={[
            {
              id: 'other-shift-1',
              sessionId: 'session-other',
              shiftName: 'Ca trùng giờ',
              roomLab: 'Phòng 101',
              startTime: new Date('2026-11-20T08:00').toISOString(),
              endTime: new Date('2026-11-20T09:30').toISOString(),
              proctorUserId: 'proctor-1',
              examinerUserId: 'examiner-other',
              proctorName: 'Giám thị 1',
              examinerName: 'Giám khảo khác',
              status: 'scheduled',
            },
          ]}
          onClose={vi.fn()}
          onCreated={vi.fn()}
        />
      </StrictMode>,
    )

    // Auto-filled on mount: prioritizes non-busy proctor-2 first, avoids busy Phòng 101 & busy proctor-1, and shares offline examiner-1 round-robin across rooms
    expect(screen.getByLabelText('Tên phòng 1')).toHaveTextContent('Phòng 102')
    expect(screen.getByLabelText('Tên phòng 2')).toHaveTextContent('Phòng 103')
    expect(screen.getByLabelText('Giám thị phòng 1')).toHaveTextContent('Giám thị 2')
    expect(screen.getByLabelText('Giám thị phòng 2')).toHaveTextContent('Chọn Giám thị')
    expect(screen.getByLabelText('Giám khảo phòng 1')).toHaveTextContent('Giám khảo 1')
    expect(screen.getByLabelText('Giám khảo phòng 2')).toHaveTextContent('Giám khảo 1')
    fireEvent.click(screen.getByLabelText('Giám thị phòng 1'))
    expect(screen.getAllByRole('option', { name: /Giám thị 1.*Bận ca khác cùng giờ/i }).length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('option', { name: /Giám thị 2/ }))

    // Clear all staff selections and verify clicking autoFillStaff under StrictMode refills 3 slots (1 non-busy proctor + 2 round-robin examiners) & reports 1 proctor shortage
    fireEvent.click(screen.getByLabelText('Giám thị phòng 1'))
    fireEvent.click(screen.getByRole('option', { name: 'Chọn Giám thị' }))
    fireEvent.click(screen.getByLabelText('Giám thị phòng 2'))
    fireEvent.click(screen.getByRole('option', { name: 'Chọn Giám thị' }))
    fireEvent.click(screen.getByLabelText('Giám khảo phòng 1'))
    fireEvent.click(screen.getByRole('option', { name: 'Chọn Giám khảo' }))
    fireEvent.click(screen.getByLabelText('Giám khảo phòng 2'))
    fireEvent.click(screen.getByRole('option', { name: 'Chọn Giám khảo' }))
    fireEvent.click(screen.getByRole('button', { name: /Tự điền nhanh Giám thị & Giám khảo/i }))

    expect(screen.getByLabelText('Giám thị phòng 1')).toHaveTextContent('Giám thị 2')
    expect(screen.getByLabelText('Giám thị phòng 2')).toHaveTextContent('Chọn Giám thị')
    expect(screen.getByLabelText('Giám khảo phòng 1')).toHaveTextContent('Giám khảo 1')
    expect(screen.getByLabelText('Giám khảo phòng 2')).toHaveTextContent('Giám khảo 1')
    expect(
      screen.getByText(/Đã tự điền 3 vị trí\. Còn 1 vị trí chưa đủ Giám thị\/Giám khảo/i),
    ).toBeInTheDocument()

    // Verify capacity upper bound is 40 seats (not 24)
    const seatInput1 = screen.getByLabelText('Sức chứa phòng 1') as HTMLInputElement
    expect(seatInput1.max).toBe('40')
    fireEvent.change(seatInput1, { target: { value: '36' } })
    expect(seatInput1.value).toBe('36')
  })

  it('ExaminationOfficerExamDetailPage preserves ?step= across reload and clears stale state + closes dialogs + resets step when switching sessionId', async () => {
    const feSession = {
      id: 'session-fe',
      courseId: 'course-1',
      semesterId: 'sem-1',
      examAttemptType: 'FE' as const,
      title: 'PRN231 · Thi lần 1',
      examDate: '2099-11-20',
      hasFollowUp: false,
      maxFollowUpQuestions: 2,
      examInputMode: 'VoiceOnly',
      transcriptBufferSeconds: 60,
      status: 'scheduled',
    }
    const reSession = {
      id: 'session-re',
      courseId: 'course-1',
      semesterId: 'sem-1',
      examAttemptType: 'RE' as const,
      title: 'PRN231 · Thi lại',
      examDate: '2099-12-05',
      hasFollowUp: false,
      maxFollowUpQuestions: 2,
      examInputMode: 'VoiceOnly',
      transcriptBufferSeconds: 60,
      status: 'scheduled',
    }
    vi.mocked(officialExamService.getSessions).mockResolvedValue([feSession, reSession])
    vi.mocked(officialExamService.getShifts).mockImplementation(async (params) =>
      params?.sessionId === 'session-fe'
        ? [
            {
              id: 'shift-fe-1',
              sessionId: 'session-fe',
              shiftName: 'Ca FE 1',
              roomLab: 'Phòng FE-101',
              startTime: '2099-11-20T08:00:00.000Z',
              endTime: '2099-11-20T09:30:00.000Z',
              proctorUserId: 'p1',
              examinerUserId: 'e1',
              proctorName: 'Giám thị FE',
              examinerName: 'Giám khảo FE',
              status: 'scheduled',
              isExamPublished: false,
              maxSeats: 24,
            },
          ]
        : [],
    )
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([])

    // 1. Mount directly at ?step=5 -> restores Tab 5 (Giám sát & Công bố) immediately (F5 behavior)
    render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-fe?step=5']}>
        <Link to="/examination-officer/exams/session-re">Chuyển sang đợt khác</Link>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    expect(
      await screen.findByRole('button', { name: 'Đổi trạng thái' }, { timeout: 3000 }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('tab', { name: /Giám sát & Công bố/i }),
    ).toHaveAttribute('aria-selected', 'true')
    // Không hiển thị nút mở đợt thi lại ngay bên trong chi tiết đợt thi khác
    expect(screen.queryByRole('button', { name: /Mở Thi lại/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Mở Thi lần 1/i })).not.toBeInTheDocument()

    // Open a dialog on session-fe, then navigate to session-re
    fireEvent.click(screen.getByRole('button', { name: 'Đổi trạng thái' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()

    // Navigate to /examination-officer/exams/session-re without ?step=
    fireEvent.click(screen.getByRole('link', { name: 'Chuyển sang đợt khác' }))

    // Dialog closes, step resets to Tab 1 (DSSV dự thi), and old FE shift disappears
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(
      await screen.findByRole('heading', { name: 'PRN231 · Thi lại' }, { timeout: 3000 }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('tab', { name: /DSSV dự thi/i }),
    ).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByText('Ca FE 1')).not.toBeInTheDocument()
  })

  it('requires confirmation before assigning or removing a student in RoomStudentsModal', async () => {
    const { proctorService } = await import('@/services/proctor.service')
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-1',
        courseId: 'course-1',
        title: 'PRN231 · Thi lần 1',
        examDate: '2099-11-20',
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 60,
        status: 'scheduled',
      },
    ])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([
      {
        id: 'shift-1',
        sessionId: 'session-1',
        shiftName: 'Ca 1',
        roomLab: 'LAB-301',
        startTime: '2099-11-20T08:00:00.000Z',
        endTime: '2099-11-20T09:30:00.000Z',
        proctorUserId: 'p1',
        examinerUserId: 'e1',
        proctorName: 'Giám thị 1',
        examinerName: 'Giám khảo 1',
        status: 'scheduled',
        isExamPublished: false,
        maxSeats: 24,
        assignedTicketsCount: 0,
        remainingSeats: 24,
      },
    ])
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([])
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
    const attendance = {
      shiftId: 'shift-1',
      shiftName: 'Ca 1',
      roomLab: 'LAB-301',
      shiftStatus: 'scheduled',
      startTime: '2099-11-20T08:00:00.000Z',
      endTime: '2099-11-20T09:30:00.000Z',
      totalSeats: 24,
      assignedTicketsCount: 0,
      checkedInCount: 0,
      inProgressCount: 0,
      submittedCount: 0,
      suspendedCount: 0,
      seats: [],
    }
    vi.mocked(proctorService.getShiftAttendance).mockResolvedValue(attendance)
    vi.mocked(officialExamService.assignTicket).mockResolvedValue({
      id: 'ticket-manual-1',
      shiftId: 'shift-1',
      studentId: 'stu-1',
      studentCode: 'SE180123',
      seatNumber: 1,
      ipAddress: null,
      status: 'SCHEDULED',
      checkedInAt: '2099-11-20T07:00:00.000Z',
      examSetId: null,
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

    fireEvent.click(await screen.findByRole('button', { name: /\+ Thêm SV \(0\)/i }, { timeout: 3000 }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(/Mã sinh viên \(MSSV\)/i), {
      target: { value: 'se180123' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Xếp vào phòng/i }))
    const addPrompt = within(await screen.findByRole('alertdialog'))
    expect(addPrompt.getByText(/SE180123.*ghế số 1/)).toBeInTheDocument()
    expect(officialExamService.assignTicket).not.toHaveBeenCalled()
    fireEvent.click(addPrompt.getByRole('button', { name: 'Hủy' }))
    expect(officialExamService.assignTicket).not.toHaveBeenCalled()
    vi.mocked(proctorService.getShiftAttendance).mockResolvedValue({
      ...attendance,
      assignedTicketsCount: 1,
      seats: [{
        seatNumber: 1, isOccupied: true, ticketId: 'ticket-manual-1', studentId: 'stu-1',
        studentCode: 'SE180123', fullName: 'Nguyễn Văn An', ipAddress: null,
        status: 'SCHEDULED', isCheckedIn: false, isSuspended: false, suspensionReason: null,
        checkedInAt: null, submittedAt: null,
      }],
    })
    fireEvent.click(screen.getByRole('button', { name: /Xếp vào phòng/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận xếp vào phòng' }))

    await waitFor(() =>
      expect(officialExamService.assignTicket).toHaveBeenCalledWith({
        shiftId: 'shift-1',
        studentCode: 'SE180123',
        seatNumber: 1,
        ipAddress: null,
        allowWithoutExamSet: true,
      }),
    )
    expect(officialExamService.assignTicket).toHaveBeenCalledTimes(1)
    const remove = await screen.findByRole('button', { name: 'Gỡ' })
    await waitFor(() => expect(remove).toBeEnabled())
    fireEvent.click(remove)
    const removePrompt = within(await screen.findByRole('alertdialog'))
    expect(removePrompt.getByText(/SE180123.*ghế số 1/)).toBeInTheDocument()
    expect(officialExamService.deleteTicket).not.toHaveBeenCalled()
    fireEvent.click(removePrompt.getByRole('button', { name: 'Hủy' }))
    expect(officialExamService.deleteTicket).not.toHaveBeenCalled()
    fireEvent.click(remove)
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận gỡ' }))
    await waitFor(() => expect(officialExamService.deleteTicket).toHaveBeenCalledWith('ticket-manual-1'))
    expect(officialExamService.deleteTicket).toHaveBeenCalledTimes(1)
  })

  it('excludes cancelled shifts from Gate Q7 warning, capacity, Step 2/4/5 counters, and short-duration badges', async () => {
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-cancelled-only',
        courseId: 'course-1',
        title: 'PRN231 · Thi lần 1',
        examDate: '2099-11-20',
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 60,
        status: 'scheduled',
        blueprintDurationMinutes: 30,
        hasShiftDurationMismatch: false,
      },
    ])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([
      {
        id: 'shift-cancelled-1',
        sessionId: 'session-cancelled-only',
        shiftName: 'Ca đã hủy',
        roomLab: 'LAB-301',
        startTime: '2099-11-20T08:00:00.000Z',
        endTime: '2099-11-20T08:20:00.000Z',
        proctorUserId: 'p1',
        examinerUserId: 'e1',
        proctorName: 'Giám thị 1',
        examinerName: 'Giám khảo 1',
        status: 'cancelled',
        isExamPublished: false,
        maxSeats: 24,
        assignedTicketsCount: 0,
        remainingSeats: 24,
      },
    ])
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([])

    render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-cancelled-only?step=2']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByText('Xem lịch sử'))
    const historyRow = screen.getByRole('row', { name: /Phòng LAB-301/ })
    expect(within(historyRow).getByText('Đã hủy')).toBeVisible()
    expect(screen.queryByRole('heading', { name: 'Phòng LAB-301' })).not.toBeInTheDocument()
    expect(screen.getByText('0 phòng đang hoạt động')).toBeInTheDocument()
    expect(screen.queryByText(/Cảnh báo lệch thời lượng ca thi/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Ngắn hơn Khung/i)).not.toBeInTheDocument()

    // Step 3 allows early preparation request even when all existing shifts are cancelled (0 active shifts)
    fireEvent.click(screen.getByRole('tab', { name: /Yêu cầu & Nhận đề/i }))
    expect(
      await screen.findByText(/Đợt thi chưa có ca thi hoạt động nào/i),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Số ca đang mở:/i)).not.toBeInTheDocument()

    const requestBtn = screen.getByRole('button', { name: /Yêu cầu chuẩn bị đề/i })
    expect(requestBtn).toBeEnabled()
    fireEvent.click(requestBtn)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Hủy$/i }))

    // Step 4 keeps auto-allocate disabled because activeShifts.length === 0
    fireEvent.click(screen.getByRole('tab', { name: /Phân bổ & Phát đề/i }))
    expect(
      screen.getByText(/Đang chờ Trưởng Bộ môn bàn giao bộ đề cho đợt thi này/i),
    ).toBeInTheDocument()
  })

  it('uses Math.floor for shift duration mismatch, renders Step 4 short-shift badge, and handles 422 SHIFT_DURATION_SHORTER_THAN_BLUEPRINT on updateShiftStatus', async () => {
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-short',
        courseId: 'course-1',
        title: 'SWP391 · Thi lần 1',
        examDate: '2099-11-20',
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 60,
        status: 'scheduled',
        blueprintDurationMinutes: 30,
        hasShiftDurationMismatch: true,
      },
    ])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([
      {
        id: 'shift-short-1',
        sessionId: 'session-short',
        shiftName: 'Ca 1',
        roomLab: 'LAB-101',
        // 29 minutes 40 seconds -> Math.floor = 29 (< 30 blueprint), Math.round would wrongly be 30!
        startTime: '2099-11-20T08:00:00.000Z',
        endTime: '2099-11-20T08:29:40.000Z',
        proctorUserId: 'p1',
        examinerUserId: 'e1',
        proctorName: 'Giám thị 1',
        examinerName: 'Giám khảo 1',
        status: 'scheduled',
        isExamPublished: false,
        maxSeats: 24,
        assignedTicketsCount: 5,
        remainingSeats: 19,
      },
    ])
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([])
    vi.mocked(officialExamService.updateShiftStatus).mockRejectedValue({
      status: 422,
      type: 'https://oralexam.fpt.edu.vn/errors/shift-duration-shorter-than-blueprint',
      detail: 'SHIFT_DURATION_SHORTER_THAN_BLUEPRINT: Độ dài ca thi (29 phút) ngắn hơn thời lượng Khung đề thi (30 phút).',
    })

    render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-short?step=4']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    // Top mismatch banner identifies Ca 1 (29 phút) via Math.floor and Step 4 card renders short-duration badge
    expect(await screen.findByText(/Ca 1 \(29 phút\)/i, {}, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.getByText('Ngắn hơn Khung (30p)')).toBeInTheDocument()
    // When handedOverCount === 0, Step 4 disables Phát bộ đề and Mở đề thi with prerequisite tooltip
    expect(screen.getByRole('button', { name: 'Phát bộ đề' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Mở đề thi' })).toBeDisabled()

    // Step 5 updateShiftStatus catches 422 SHIFT_DURATION_SHORTER_THAN_BLUEPRINT cleanly inside modal and blocks scheduled->completed FSM jump
    fireEvent.click(screen.getByRole('tab', { name: /Giám sát & Công bố/i }))
    fireEvent.click(await screen.findByRole('button', { name: 'Đổi trạng thái' }))
    const statusDialog = await screen.findByRole('dialog')
    const statusSelect = statusDialog.querySelector('#next-shift-status') as HTMLButtonElement
    fireEvent.click(statusSelect)
    const statusOptions = within(statusDialog).getAllByRole('option')
    expect(statusOptions.map((option) => option.textContent?.trim())).toEqual([
      'Đang diễn ra',
      'Đã hủy',
    ])
    fireEvent.click(within(statusDialog).getByRole('option', { name: 'Đang diễn ra' }))

    fireEvent.change(await screen.findByLabelText(/Lý do hủy phòng/i), {
      target: { value: 'Kiểm tra lỗi thời lượng ca' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Cập nhật trạng thái' }))

    expect(
      await screen.findByText(
        /Thời lượng ca thi đang ngắn hơn thời lượng tối thiểu của Khung đề thi thật.*Bước 2 · Tạo Ca/i,
      ),
    ).toBeInTheDocument()
    expect(statusDialog.querySelector('[role="alert"]')).toHaveTextContent(
      /Thời lượng ca thi đang ngắn hơn thời lượng tối thiểu của Khung đề thi thật/i,
    )
  })

  it('disables room editing once shift isExamPublished and blocks scheduled->in_progress for 0-ticket unpublished shift', async () => {
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-lock-edit',
        courseId: 'course-1',
        title: 'PRN231 · FE',
        examDate: '2099-11-20',
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 60,
        status: 'scheduled',
      },
    ])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([
      {
        id: 'shift-published',
        sessionId: 'session-lock-edit',
        shiftName: 'Ca Đã Mở Đề',
        roomLab: 'Phòng 201',
        startTime: '2099-11-20T08:00:00.000Z',
        endTime: '2099-11-20T09:30:00.000Z',
        proctorUserId: 'p1',
        examinerUserId: 'e1',
        proctorName: 'Giám thị 1',
        examinerName: 'Giám khảo 1',
        status: 'scheduled',
        isExamPublished: true,
        maxSeats: 24,
        assignedTicketsCount: 5,
      },
      {
        id: 'shift-empty-unpub',
        sessionId: 'session-lock-edit',
        shiftName: 'Ca Trống Chưa Mở Đề',
        roomLab: 'Phòng 202',
        startTime: '2099-11-20T10:00:00.000Z',
        endTime: '2099-11-20T11:30:00.000Z',
        proctorUserId: 'p2',
        examinerUserId: 'e2',
        proctorName: 'Giám thị 2',
        examinerName: 'Giám khảo 2',
        status: 'scheduled',
        isExamPublished: false,
        maxSeats: 24,
        assignedTicketsCount: 0,
      },
    ])
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([])

    render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-lock-edit?step=2']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    const editButtons = await screen.findAllByRole('button', { name: 'Chỉnh sửa phòng và lịch' })
    expect(editButtons).toHaveLength(1)
    expect(editButtons[0]).toBeDisabled()
    expect(screen.getByText('Khung đề & đề xuất')).toBeInTheDocument()
    expect(screen.queryByText(/SV\/phòng/i)).not.toBeInTheDocument()
    const shiftGroupFilter = screen.getByRole('button', { name: 'Ca thi cần xem' })
    expect(shiftGroupFilter).toHaveTextContent('Ca 1')
    fireEvent.click(shiftGroupFilter)
    expect(screen.getAllByRole('option').map((option) => option.textContent?.trim())).toEqual([
      'Ca 1',
      'Ca 2',
    ])
    fireEvent.click(screen.getByRole('option', { name: 'Ca 1' }))
    expect(
      screen.getByRole('button', { name: /Thêm phòng vào Ca 1/ }),
    ).toBeDisabled()
    expect(screen.getByText('Phòng 201')).toBeInTheDocument()
    expect(screen.queryByText('Phòng 202')).not.toBeInTheDocument()
    fireEvent.click(shiftGroupFilter)
    fireEvent.click(screen.getByRole('option', { name: 'Ca 2' }))
    expect(screen.queryByText('Phòng 201')).not.toBeInTheDocument()
    expect(screen.getByText('Phòng 202')).toBeInTheDocument()
    const selectedRoomEditButtons = await screen.findAllByRole('button', {
      name: 'Chỉnh sửa phòng và lịch',
    })
    expect(selectedRoomEditButtons).toHaveLength(1)
    expect(selectedRoomEditButtons[0]).toBeEnabled()
    expect(
      screen.getByRole('button', { name: /Danh sách thí sinh \(0\) tại Phòng 202/ }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /Thêm phòng vào Ca 2/ }),
    ).toBeEnabled()
    fireEvent.click(await screen.findByRole('button', { name: /Thao tác khác tại/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Xóa phòng thi' }))
    expect(await screen.findByRole('heading', { name: 'Xóa phòng thi chưa mở?' })).toBeInTheDocument()
    expect(screen.getByText(/Phòng 202 thuộc Ca Trống Chưa Mở Đề/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Hủy$/i }))

    fireEvent.click(screen.getByRole('tab', { name: /Giám sát & Công bố/i }))
    const changeStatusButtons = await screen.findAllByRole('button', { name: 'Đổi trạng thái' })
    fireEvent.click(changeStatusButtons[1])
    const dialog = await screen.findByRole('dialog')
    const select = dialog.querySelector('#next-shift-status') as HTMLButtonElement
    fireEvent.click(select)
    expect(within(dialog).getAllByRole('option')).toHaveLength(1)
    expect(within(dialog).getByRole('option', { name: 'Đã hủy' })).toBeInTheDocument()
    expect(dialog).toHaveTextContent(/chưa có thí sinh và chưa mở đề/i)
  })

  it('requires confirmation and calls the guarded unpublish endpoint for a future opened shift', async () => {
    const startTime = new Date(Date.now() + 20 * 60_000).toISOString()
    const endTime = new Date(Date.now() + 110 * 60_000).toISOString()
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-unpublish',
        courseId: 'course-1',
        title: 'PRN231 · FE',
        examDate: startTime.slice(0, 10),
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 60,
        status: 'scheduled',
      },
    ])
    const openedShift = {
      id: 'shift-unpublish',
      sessionId: 'session-unpublish',
      shiftName: 'Ca 1',
      roomLab: 'Phòng 201',
      startTime,
      endTime,
      proctorUserId: 'p1',
      examinerUserId: 'e1',
      proctorName: 'Giám thị 1',
      examinerName: 'Giám khảo 1',
      status: 'scheduled',
      isExamPublished: true,
      isGradesPublished: false,
      maxSeats: 24,
      assignedTicketsCount: 0,
    }
    vi.mocked(officialExamService.getShifts)
      .mockResolvedValueOnce([openedShift])
      .mockResolvedValue([
      {
        ...openedShift,
        isExamPublished: false,
        maxSeats: 24,
      },
    ])
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([])
    vi.mocked(officialExamService.unpublishShift).mockResolvedValue({
      success: true,
      shiftId: 'shift-unpublish',
      isExamPublished: false,
      message: 'Đã thu hồi mở đề.',
    })

    render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-unpublish?step=2']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('button', { name: /Thao tác khác tại/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Thu hồi mở đề' }))
    expect(await screen.findByRole('heading', { name: /Thu hồi mở đề tại Phòng 201\?/i })).toBeInTheDocument()
    expect(screen.getByText(/chưa có vé nào điểm danh, gắn thiết bị hoặc tải gói đề/i)).toBeInTheDocument()
    expect(officialExamService.unpublishShift).not.toHaveBeenCalled()

    const confirmDialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Thu hồi mở đề' }))
    await waitFor(() =>
      expect(officialExamService.unpublishShift).toHaveBeenCalledWith('shift-unpublish'),
    )
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: /Thu hồi mở đề tại Phòng 201\?/i })).not.toBeInTheDocument(),
    )
    expect(screen.queryByRole('button', { name: 'Thu hồi mở đề' })).not.toBeInTheDocument()
  })

  it('Package C2 & D: auto-jumps to the first incomplete workflow step when ?step= is omitted and uses ExamRoomSelect with busy warnings in edit shift modal', async () => {
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-auto-step',
        courseId: 'course-1',
        title: 'SWD392 · FE',
        examDate: '2099-11-20',
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 60,
        status: 'scheduled',
        candidateCount: 30,
      },
    ])
    // Case 1: Roster imported (30 SV) but 0 shifts -> auto-jumps to Step 2
    vi.mocked(officialExamService.getShifts).mockResolvedValueOnce([])
    vi.mocked(officialExamService.getExamSets).mockResolvedValueOnce([])

    const firstRender = render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-auto-step']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: /Tạo Ca & Phòng/i })).toHaveAttribute(
        'aria-selected',
        'true',
      ),
    )
    firstRender.unmount()

    // Case 2: Roster + 2 overlapping shifts exist, 0 handed-over sets -> auto-jumps to Step 3;
    // switching to Step 2 edit modal uses ExamRoomSelect and warns on overlapping room/staff
    vi.mocked(officialExamService.getShifts).mockResolvedValueOnce([
      {
        id: 'shift-a',
        sessionId: 'session-auto-step',
        shiftName: 'Ca 1 - P101',
        roomLab: 'Phòng 101',
        startTime: '2099-11-20T08:00:00.000Z',
        endTime: '2099-11-20T09:30:00.000Z',
        proctorUserId: 'p1',
        examinerUserId: 'e1',
        proctorName: 'Giám thị 1',
        examinerName: 'Giám khảo 1',
        status: 'scheduled',
        isExamPublished: false,
        maxSeats: 24,
      },
      {
        id: 'shift-b',
        sessionId: 'session-auto-step',
        shiftName: 'Ca 1 - P102',
        roomLab: 'Phòng 102',
        startTime: '2099-11-20T08:00:00.000Z',
        endTime: '2099-11-20T09:30:00.000Z',
        proctorUserId: 'p2',
        examinerUserId: 'e2',
        proctorName: 'Giám thị 2',
        examinerName: 'Giám khảo 2',
        status: 'scheduled',
        isExamPublished: false,
        maxSeats: 24,
      },
    ])
    vi.mocked(officialExamService.getExamSets).mockResolvedValueOnce([])

    render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-auto-step']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: /Yêu cầu & Nhận đề/i })).toHaveAttribute(
        'aria-selected',
        'true',
      ),
    )

    fireEvent.click(screen.getByRole('tab', { name: /Tạo Ca & Phòng/i }))
    const editButtons = await screen.findAllByRole('button', { name: 'Chỉnh sửa phòng và lịch' })
    fireEvent.click(editButtons[0])

    const roomSelect = await screen.findByLabelText('Tên phòng *')
    expect(roomSelect.tagName).toBe('BUTTON')
    expect(roomSelect).toHaveTextContent('Phòng 101')
    fireEvent.click(roomSelect)
    fireEvent.click(screen.getByRole('option', { name: /Phòng 102/ }))
    expect(screen.getByText(/Đang bận cùng khung giờ.*Ca 1 - P102/i)).toBeInTheDocument()
  })

  it('renders Steps 2, 3, and 5 of ExaminationOfficerExamDetailPage with eoUi surfaces and interactive handlers/dialogs intact', async () => {
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-eo-ui',
        courseId: 'course-1',
        title: 'PRN231 · FE',
        examDate: '2099-11-20',
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 60,
        status: 'scheduled',
        blueprintDurationMinutes: 30,
      },
    ])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([
      {
        id: 'shift-step-sched',
        sessionId: 'session-eo-ui',
        shiftName: 'Ca 1',
        roomLab: 'Phòng 101',
        startTime: '2099-11-20T08:00:00.000Z',
        endTime: '2099-11-20T09:00:00.000Z',
        proctorUserId: 'p1',
        examinerUserId: 'e1',
        proctorName: 'Giám thị 1',
        examinerName: 'Giám khảo 1',
        status: 'scheduled',
        isExamPublished: false,
        isGradesPublished: false,
        maxSeats: 24,
        assignedTicketsCount: 12,
      },
      {
        id: 'shift-step-pub',
        sessionId: 'session-eo-ui',
        shiftName: 'Ca 2',
        roomLab: 'Phòng 102',
        startTime: '2099-11-20T10:00:00.000Z',
        endTime: '2099-11-20T11:00:00.000Z',
        proctorUserId: 'p2',
        examinerUserId: 'e2',
        proctorName: 'Giám thị 2',
        examinerName: 'Giám khảo 2',
        status: 'completed',
        isExamPublished: true,
        isGradesPublished: true,
        gradesPublishedAt: '2099-11-20T11:30:00.000Z',
        maxSeats: 24,
        assignedTicketsCount: 20,
      },
    ])
    vi.mocked(examPreparationService.list).mockResolvedValue([
      {
        id: 'prep-eo-ui',
        sessionId: 'session-eo-ui',
        requiredSetCount: 2,
        handedOverSetCount: 1,
        deadline: '2099-11-18T10:00:00.000Z',
        status: 'IN_PROGRESS',
        handedOverSets: [],
      } as never,
    ])
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([
      {
        ...handedOverExamSet,
        id: 'set-eo-ui-1',
        sessionId: 'session-eo-ui',
        questions: [{ id: 'q-1' }, { id: 'q-2' }],
        handedOverAt: '2099-11-17T08:00:00.000Z',
      } as never,
    ])

    const { container } = render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-eo-ui?step=2']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    // Step 2: eoUi card & interactive shift edit dialog
    const step2Heading = await screen.findByRole(
      'heading',
      { name: /Bước 2 · Ca & Phòng thi/i },
      { timeout: 3000 },
    )
    const step2Section = step2Heading.closest('section')
    expect(step2Section).not.toBeNull()
    expect(step2Section).toHaveClass('rounded-2xl')

    const editButtons = await screen.findAllByRole('button', { name: 'Chỉnh sửa phòng và lịch' })
    fireEvent.click(editButtons[0])
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Hủy$/i }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    // Transition Step 2 -> Step 3 via action button
    fireEvent.click(screen.getByRole('button', { name: /Sang Bước 3 · Yêu cầu đề/i }))
    const step3Heading = await screen.findByRole('heading', {
      name: /Bước 3 · Yêu cầu & Nhận bàn giao Bộ đề/i,
    })
    const step3Section = step3Heading.closest('section')
    expect(step3Section).toHaveClass('rounded-2xl')
    expect(screen.getByText('Đã gửi yêu cầu chuẩn bị đề cho Trưởng BM')).toBeInTheDocument()
    expect(screen.getByText('BANK-PRN231-01')).toBeInTheDocument()

    // Transition Step 3 -> Step 4 via action button, then Step 5 tab
    fireEvent.click(screen.getByRole('button', { name: /Sang Bước 4 · Phân bổ & Phát đề/i }))
    expect(
      await screen.findByRole('heading', { name: /Bước 4 · Phân bổ thí sinh & Phát đề/i }),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: /Giám sát & Công bố/i }))
    const step5Heading = await screen.findByRole('heading', {
      name: /Bước 5 · Điều khiển & Giám sát trực tiếp/i,
    })
    const gradesHeading = screen.getByRole('heading', {
      name: /Công bố điểm & Xuất biên bản/i,
    })
    expect(step5Heading.closest('section')).toHaveClass('rounded-2xl')
    expect(gradesHeading.closest('section')).toHaveClass('rounded-2xl')
    expect(container.querySelector('table')).toBeInTheDocument()
    expect(screen.getByText('Đã công bố')).toBeInTheDocument()
    expect(screen.getByText('Chưa công bố')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Xem bảng điểm/i })).toHaveAttribute(
      'href',
      '/examination-officer/grades/shift-step-pub',
    )

    fireEvent.click(screen.getByRole('button', { name: 'Đổi trạng thái' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  it('allows room/staff edits on an existing <45m legacy shift when keeping original schedule, but blocks submitting <45m when schedule changes', async () => {
    const { courseService } = await import('@/services/course.service')
    vi.mocked(courseService.getShiftStaffCandidates).mockResolvedValue({
      proctors: [
        { userId: 'proctor-uuid-1', fullName: 'Giám thị A', detail: 'gt.a@fe.edu.vn' },
      ],
      examiners: [
        { userId: 'examiner-uuid-1', fullName: 'Giám khảo B', detail: 'gk.b@fe.edu.vn' },
      ],
      departmentHeadIds: [],
    })
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-legacy-1',
        courseId: 'course-1',
        title: 'PRN231 · FE',
        examDate: '2099-11-20',
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 60,
        status: 'scheduled',
      },
    ])
    const legacyShift = {
      id: 'shift-legacy-30m',
      sessionId: 'session-legacy-1',
      shiftName: 'Ca cũ 30p',
      roomLab: 'LAB-301',
      startTime: '2099-11-20T08:00:00.000Z',
      endTime: '2099-11-20T08:30:00.000Z',
      proctorUserId: 'proctor-uuid-1',
      examinerUserId: 'examiner-uuid-1',
      proctorName: 'Giám thị A',
      examinerName: 'Giám khảo B',
      status: 'scheduled',
      isExamPublished: false,
      maxSeats: 24,
    }
    vi.mocked(officialExamService.getShifts).mockResolvedValue([legacyShift])
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([])
    vi.mocked(officialExamService.updateShift).mockResolvedValue(undefined)

    render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-legacy-1?step=2']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Chỉnh sửa phòng và lịch' }, { timeout: 3000 }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.queryByLabelText('Tên ca *')).not.toBeInTheDocument()
    expect(
      screen.queryByText(/Độ dài ca thi \(30 phút\) phải tối thiểu 45 phút\./i),
    ).not.toBeInTheDocument()

    // Keeping original 30m schedule allows saving room/staff updates
    fireEvent.click(screen.getByRole('button', { name: 'Lưu cập nhật phòng' }))

    await waitFor(() =>
      expect(officialExamService.updateShift).toHaveBeenCalledWith(
        'shift-legacy-30m',
        expect.objectContaining({
          shiftName: 'Ca cũ 30p',
          startTime: '2099-11-20T08:00:00.000Z',
          endTime: '2099-11-20T08:30:00.000Z',
        }),
      ),
    )

    // Re-open edit dialog and modify schedule to 20 minutes -> blocked client-side
    fireEvent.click(await screen.findByRole('button', { name: 'Chỉnh sửa phòng và lịch' }, { timeout: 3000 }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    const startInput = screen.getByLabelText('Bắt đầu *') as HTMLInputElement
    const startMs = new Date(startInput.value).getTime()
    const end20 = new Date(startMs + 20 * 60_000)
    const pad2 = (n: number) => String(n).padStart(2, '0')
    const end20Local = `${end20.getFullYear()}-${pad2(end20.getMonth() + 1)}-${pad2(end20.getDate())}T${pad2(end20.getHours())}:${pad2(end20.getMinutes())}`

    fireEvent.change(screen.getByLabelText('Kết thúc *'), {
      target: { value: end20Local },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu cập nhật phòng' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Độ dài ca thi (20 phút) phải tối thiểu 45 phút.',
    )
    expect(officialExamService.updateShift).toHaveBeenCalledTimes(1)
  })
})
