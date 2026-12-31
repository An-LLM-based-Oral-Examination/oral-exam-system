import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { InClassShiftResultsPage } from '../InClassShiftResultsPage'
import { inClassShiftService } from '@/services/inClassShift.service'

vi.mock('@/services/signalr.service', () => ({
  createInClassShiftHubConnection: () => ({
    on: vi.fn(),
    off: vi.fn(),
    onreconnected: vi.fn(),
    onclose: vi.fn(),
    start: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn().mockResolvedValue(undefined),
    invoke: vi.fn().mockResolvedValue(undefined),
  }),
}))

vi.mock('@/services/inClassShift.service', () => ({
  inClassShiftService: {
    getShift: vi.fn(),
    listSubmissions: vi.fn(),
    gradeAnswer: vi.fn(),
    gradeExam: vi.fn(),
    finalizeGrades: vi.fn(),
    getActivePassword: vi.fn(),
    markParticipantAbsent: vi.fn(),
    suspendParticipant: vi.fn(),
    setParticipantHold: vi.fn(),
    exportShiftGrades: vi.fn(),
    closeShift: vi.fn(),
    activateShift: vi.fn(),
  },
}))

describe('InClassShiftResultsPage M5-2 ABSENT handling', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  const shiftFixture = () => ({
    id: 'shift-closed-1',
    classId: 'cls-1',
    className: 'PRN231 - SE1801',
    courseCode: 'PRN231',
    title: 'Ca kiểm tra đã đóng có SV vắng',
    description: '',
    status: 'CLOSED',
    isLocked: false,
    startTime: '2026-11-20T08:00:00Z',
    endTime: '2026-11-20T09:00:00Z',
    durationMinutes: 60,
    examDurationMinutes: 20,
    questionCount: 2,
    hasFollowUp: false,
    maxFollowUpQuestions: 0,
    isAutoPublishGrades: false,
    questionPoolMode: 'ALL_COURSE_BANK',
    selectedDifficulties: ['easy'],
    selectedCloIds: [],
    passwordRotationSeconds: 300,
    gracePeriodSeconds: 45,
    joinedCount: 2,
    submittedCount: 1,
    createdAt: '2026-11-20T07:50:00Z',
  } satisfies Awaited<ReturnType<typeof inClassShiftService.getShift>>)

  it.each(['direct', 'hold-suspend', 'hold-release'])('handles violations via %s', async (flow) => {
    const shiftId = 'active'
    const studentId = 'student'
    vi.mocked(inClassShiftService.getShift).mockResolvedValue({ ...shiftFixture(), id: shiftId, status: 'ACTIVE' })
    vi.mocked(inClassShiftService.listSubmissions).mockResolvedValue([{
      id: studentId, shiftId, studentId, studentName: 'Sinh viên A', studentCode: 'SE001',
      joinedAt: '2026-11-20T08:00:00Z', status: 'IN_PROGRESS', aiScore: null, finalScore: null, overridden: false, answers: [],
    }])
    vi.mocked(inClassShiftService.setParticipantHold).mockImplementation(async (_, __, body) => ({
      shiftId, studentId, ...body,
    }))
    render(
      <MemoryRouter initialEntries={['/lecturer/classes/cls-1/shifts/active/results']}>
        <Routes>
          <Route path="/lecturer/classes/:classId/shifts/:shiftId/results" element={<InClassShiftResultsPage />} />
        </Routes>
      </MemoryRouter>,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Xử lý vi phạm' }))
    expect(screen.getByRole('radio', { name: 'Tạm khóa bài' })).toBeChecked()
    if (flow === 'direct') {
      fireEvent.click(screen.getByRole('radio', { name: 'Đình chỉ' }))
    } else {
      fireEvent.click(screen.getByRole('button', { name: 'Xác nhận tạm khóa' }))
      const release = await screen.findByRole('button', { name: 'Mở khóa bài' })
      if (flow === 'hold-release') {
        fireEvent.click(release)
        expect(await screen.findByRole('button', { name: 'Xử lý vi phạm' })).toBeEnabled()
        expect(inClassShiftService.suspendParticipant).not.toHaveBeenCalled()
        return
      }
      fireEvent.click(screen.getByRole('button', { name: 'Đình chỉ' }))
    }
    const confirm = screen.getByRole('button', { name: 'Xác nhận đình chỉ' })
    expect(confirm).toBeDisabled()
    fireEvent.change(screen.getByLabelText(/Lý do đình chỉ/), { target: { value: ' Vi phạm ' } })
    fireEvent.click(confirm)
    await waitFor(() => expect(inClassShiftService.suspendParticipant).toHaveBeenCalledWith(shiftId, studentId, 'Vi phạm'))
    expect(inClassShiftService.setParticipantHold).toHaveBeenCalledTimes(flow === 'direct' ? 0 : 1)
  })

  it('renders Vắng mặt badge, excludes ABSENT from inProgressCount to unlock finalize, and disables grading for ABSENT student', async () => {
    vi.mocked(inClassShiftService.getShift).mockResolvedValue(shiftFixture())

    vi.mocked(inClassShiftService.listSubmissions).mockResolvedValue([
      {
        id: 'stu-graded',
        shiftId: 'shift-closed-1',
        studentId: 'stu-graded',
        studentCode: 'SE180001',
        studentName: 'Nguyễn Đã Thi',
        status: 'GRADED',
        aiScore: 8.5,
        finalScore: 8.5,
        overridden: false,
        answers: [
          {
            answerId: 'ans-1',
            questionId: 'q-1',
            orderIndex: 1,
            title: 'Câu 1',
            content: 'Nội dung 1',
            status: 'GRADED',
            transcript: 'Đã trả lời đầy đủ.',
            aiScore: 8.5,
          },
        ],
        joinedAt: '2026-11-20T08:05:00Z',
        submittedAt: '2026-11-20T08:15:00Z',
      },
      {
        id: 'stu-absent',
        shiftId: 'shift-closed-1',
        studentId: 'stu-absent',
        studentCode: 'SE180002',
        studentName: 'Trần Vắng Mặt',
        status: 'ABSENT',
        aiScore: null,
        finalScore: null,
        overridden: false,
        answers: [],
        joinedAt: '2026-11-20T08:05:00Z',
        submittedAt: null,
      },
    ])

    render(
      <MemoryRouter initialEntries={['/lecturer/classes/cls-1/shifts/shift-closed-1/results']}>
        <Routes>
          <Route
            path="/lecturer/classes/:classId/shifts/:shiftId/results"
            element={<InClassShiftResultsPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Trần Vắng Mặt')).toBeInTheDocument()
    expect(screen.getByText('Vắng mặt')).toBeVisible()
    expect(screen.getByText(/1 SV vắng mặt/)).toBeInTheDocument()
    expect(screen.queryByText(/SV đang làm/)).toBeNull()

    // Nút chốt sổ phải được mở khóa dù có SV vắng mặt
    const finalizeBtn = screen.getByRole('button', { name: /Chốt bảng điểm thành phần/i })
    expect(finalizeBtn).toBeEnabled()

    // Mở ngăn chi tiết SV vắng mặt -> không hiện nút chỉnh điểm
    fireEvent.click(screen.getByText('Trần Vắng Mặt'))
    expect(await screen.findByText('Sinh viên vắng mặt')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Chỉnh điểm cả bài/i })).toBeNull()
  })

  it('Wave 1B: keeps finalize locked while partial GRADING, supports per-question gradeAnswer, suspension, and exportShiftGrades', async () => {
    vi.mocked(inClassShiftService.getShift).mockResolvedValue({
      id: 'shift-closed-2',
      classId: 'cls-1',
      className: 'PRN231 - SE1801',
      courseCode: 'PRN231',
      title: 'Ca đang chấm dở 1/2 câu',
      description: '',
      status: 'CLOSED',
      isLocked: false,
      startTime: '2026-11-20T08:00:00Z',
      endTime: '2026-11-20T09:00:00Z',
      durationMinutes: 60,
      examDurationMinutes: 20,
      questionCount: 2,
      hasFollowUp: false,
      maxFollowUpQuestions: 0,
      isAutoPublishGrades: false,
      questionPoolMode: 'ALL_COURSE_BANK',
      selectedDifficulties: ['easy'],
      selectedCloIds: [],
      passwordRotationSeconds: 300,
      gracePeriodSeconds: 45,
      joinedCount: 2,
      submittedCount: 1,
      createdAt: '2026-11-20T07:50:00Z',
    })

    const partialStudent = {
      id: 'stu-partial',
      shiftId: 'shift-closed-2',
      studentId: 'stu-partial',
      studentCode: 'SE180010',
      studentName: 'Lê Đang Chấm',
      status: 'GRADING' as const,
      // Kể cả nếu mock trả sẵn aiScore/finalScore cục bộ, trang vẫn phải chặn chốt khi còn câu GRADING
      aiScore: 8.0,
      finalScore: 8.0,
      overridden: false,
      answers: [
        {
          answerId: 'ans-1',
          questionId: 'q-1',
          orderIndex: 1,
          mainOrderIndex: 1,
          title: 'Câu 1',
          content: 'Nội dung câu 1',
          status: 'GRADED' as const,
          transcript: 'Trả lời câu 1',
          aiScore: 8.0,
        },
        {
          answerId: 'ans-2',
          questionId: 'q-2',
          orderIndex: 2,
          mainOrderIndex: 2,
          title: 'Câu 2',
          content: 'Nội dung câu 2',
          status: 'GRADING' as const,
          transcript: 'Trả lời câu 2',
          aiScore: null,
        },
      ],
      joinedAt: '2026-11-20T08:05:00Z',
      submittedAt: '2026-11-20T08:15:00Z',
    }

    const noSubmitStudent = {
      id: 'stu-empty',
      shiftId: 'shift-closed-2',
      studentId: 'stu-empty',
      studentCode: 'SE180011',
      studentName: 'Phạm Chưa Nộp',
      status: 'JOINED' as const,
      aiScore: null,
      finalScore: null,
      overridden: false,
      answers: [
        {
          answerId: 'pending-stu-empty-q-1',
          questionId: 'q-1',
          orderIndex: 1,
          mainOrderIndex: 1,
          title: 'Câu 1',
          content: 'Nội dung câu 1',
          status: 'PENDING' as const,
        },
      ],
      joinedAt: '2026-11-20T08:05:00Z',
      submittedAt: null,
    }

    vi.mocked(inClassShiftService.listSubmissions).mockResolvedValue([
      partialStudent,
      noSubmitStudent,
    ])
    vi.mocked(inClassShiftService.gradeAnswer).mockResolvedValue(partialStudent)
    vi.mocked(inClassShiftService.markParticipantAbsent).mockResolvedValue(undefined)
    vi.mocked(inClassShiftService.exportShiftGrades).mockResolvedValue({
      blob: new Blob(['xlsx']),
      fileName: 'bang-diem.xlsx',
    })

    const createObjectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock')
    const revokeObjectUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    render(
      <MemoryRouter initialEntries={['/lecturer/classes/cls-1/shifts/shift-closed-2/results']}>
        <Routes>
          <Route
            path="/lecturer/classes/:classId/shifts/:shiftId/results"
            element={<InClassShiftResultsPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Lê Đang Chấm')).toBeInTheDocument()
    // Nút chốt sổ phải bị KHÓA và hiển thị lý do
    const finalizeBtn = screen.getByRole('button', { name: /Chốt bảng điểm thành phần/i })
    expect(finalizeBtn).toBeDisabled()

    // Xuất Excel gọi đúng endpoint
    fireEvent.click(screen.getByRole('button', { name: /Xuất Excel/i }))
    await waitFor(() =>
      expect(inClassShiftService.exportShiftGrades).toHaveBeenCalledWith('shift-closed-2'),
    )

    expect(screen.queryByRole('button', { name: /^Đánh dấu vắng$/i })).toBeNull()
    fireEvent.click(screen.getAllByRole('button', { name: 'Xử lý vi phạm' })[1])
    const confirm = screen.getByRole('button', { name: 'Xác nhận đình chỉ' })
    expect(confirm).toBeDisabled()
    fireEvent.change(screen.getByLabelText(/Lý do đình chỉ/), { target: { value: ' Vi phạm ' } })
    fireEvent.click(confirm)
    await waitFor(() => expect(inClassShiftService.suspendParticipant).toHaveBeenCalledWith(
      'shift-closed-2', 'stu-empty', 'Vi phạm',
    ))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Xác nhận đình chỉ' })).toBeNull())

    // Mở bài SV đang chấm -> thấy điểm riêng câu 1 (8.0/10) và Chỉnh điểm câu này gọi gradeAnswer
    fireEvent.click(screen.getByText('Lê Đang Chấm'))
    expect(await screen.findByText('Điểm riêng · Câu 1')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Chỉnh điểm câu này/i }))
    fireEvent.change(await screen.findByLabelText(/Điểm câu này/i), { target: { value: '9.0' } })
    fireEvent.change(screen.getByLabelText(/Nhận xét \/ lý do hậu kiểm/i), {
      target: { value: 'Giải thích rõ kiến trúc.' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu điểm câu này' }))
    await waitFor(() =>
      expect(inClassShiftService.gradeAnswer).toHaveBeenCalledWith(
        'shift-closed-2',
        'stu-partial',
        'ans-1',
        { lecturerScore: 9, lecturerComment: 'Giải thích rõ kiến trúc.' },
      ),
    )

    createObjectUrl.mockRestore()
    revokeObjectUrl.mockRestore()
  })

  it('surfaces DLQ guidance when closed shift still has ungraded submissions', async () => {
    vi.mocked(inClassShiftService.getShift).mockResolvedValue({
      id: 'shift-dlq-1',
      classId: 'cls-1',
      className: 'PRN231 - SE1801',
      courseCode: 'PRN231',
      title: 'Ca có bài lỗi hàng đợi chấm',
      description: '',
      status: 'CLOSED',
      isLocked: false,
      startTime: '2026-11-20T08:00:00Z',
      endTime: '2026-11-20T09:00:00Z',
      durationMinutes: 60,
      examDurationMinutes: 20,
      questionCount: 1,
      hasFollowUp: false,
      maxFollowUpQuestions: 0,
      isAutoPublishGrades: false,
      questionPoolMode: 'ALL_COURSE_BANK',
      selectedDifficulties: ['easy'],
      selectedCloIds: [],
      passwordRotationSeconds: 300,
      gracePeriodSeconds: 45,
      joinedCount: 1,
      submittedCount: 1,
      createdAt: '2026-11-20T07:50:00Z',
    })
    vi.mocked(inClassShiftService.listSubmissions).mockResolvedValue([
      {
        id: 'stu-dlq',
        shiftId: 'shift-dlq-1',
        studentId: 'stu-dlq',
        studentCode: 'SE180088',
        studentName: 'Phạm Chờ Hàng Đợi',
        status: 'GRADING',
        aiScore: null,
        finalScore: null,
        overridden: false,
        answers: [
          {
            answerId: 'ans-dlq-1',
            questionId: 'q-1',
            orderIndex: 1,
            title: 'Câu 1',
            content: 'Nội dung 1',
            status: 'GRADING',
            transcript: 'Câu trả lời đã lưu.',
            aiScore: null,
          },
        ],
        joinedAt: '2026-11-20T08:05:00Z',
        submittedAt: '2026-11-20T08:15:00Z',
      },
    ])

    render(
      <MemoryRouter initialEntries={['/lecturer/classes/cls-1/shifts/shift-dlq-1/results']}>
        <Routes>
          <Route
            path="/lecturer/classes/:classId/shifts/:shiftId/results"
            element={<InClassShiftResultsPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Phạm Chờ Hàng Đợi')).toBeInTheDocument()
    expect(
      screen.getByText(/liên hệ Quản trị viên kiểm tra hàng đợi chấm lại/i),
    ).toBeInTheDocument()
  })
})
