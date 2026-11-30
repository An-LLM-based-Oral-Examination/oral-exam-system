import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { InClassShiftResultsPage } from '../InClassShiftResultsPage'
import { inClassShiftService } from '@/services/inClassShift.service'

vi.mock('@/services/signalr.service', () => ({
  createInClassShiftHubConnection: () => ({
    on: vi.fn(),
    off: vi.fn(),
    onreconnected: vi.fn(),
    start: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn().mockResolvedValue(undefined),
    invoke: vi.fn().mockResolvedValue(undefined),
  }),
}))

vi.mock('@/services/inClassShift.service', () => ({
  inClassShiftService: {
    getShift: vi.fn(),
    listSubmissions: vi.fn(),
    gradeExam: vi.fn(),
    finalizeGrades: vi.fn(),
    getActivePassword: vi.fn(),
  },
}))

describe('InClassShiftResultsPage M5-2 ABSENT handling', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders Vắng mặt badge, excludes ABSENT from inProgressCount to unlock finalize, and disables grading for ABSENT student', async () => {
    vi.mocked(inClassShiftService.getShift).mockResolvedValue({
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
    })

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
    expect(screen.getAllByText('Vắng mặt').length).toBeGreaterThanOrEqual(2)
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
})
