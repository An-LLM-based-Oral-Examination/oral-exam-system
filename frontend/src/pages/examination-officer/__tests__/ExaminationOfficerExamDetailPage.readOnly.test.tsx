import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ExaminationOfficerExamDetailPage } from '../ExaminationOfficerExamDetailPage'
import { classService } from '@/services/class.service'
import { deadLetterQueueService } from '@/services/deadLetterQueue.service'
import { examPreparationService } from '@/services/examPreparation.service'
import { officialExamService } from '@/services/officialExam.service'
import type { OfficialExamSession } from '@/types/officialExam.types'

vi.mock('@/services/class.service', () => ({
  classService: { listSemesters: vi.fn() },
}))

vi.mock('@/services/deadLetterQueue.service', () => ({
  deadLetterQueueService: { listForExaminationOfficer: vi.fn() },
}))

vi.mock('@/services/examPreparation.service', () => ({
  examPreparationService: { list: vi.fn() },
}))

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getSessions: vi.fn(),
    getShifts: vi.fn(),
    getEnrollmentEstimate: vi.fn(),
    getExamSets: vi.fn(),
    getBusySchedules: vi.fn(),
    getShiftStaff: vi.fn(),
  },
}))

vi.mock('@/components/examination-officer/CandidateRosterImportPanel', () => ({
  CandidateRosterImportPanel: () => <button type="button">Thêm thí sinh</button>,
}))

const sessionFixture: OfficialExamSession = {
  id: 'session-cancelled',
  courseId: 'course-1',
  courseCode: 'PRN231',
  courseName: 'Programming',
  semesterId: 'semester-1',
  examAttemptType: 'FE',
  examStructureId: null,
  title: 'PRN231 · Thi lần 1',
  examDate: '2026-12-20',
  hasFollowUp: false,
  maxFollowUpQuestions: 2,
  examInputMode: 'VoiceWithTranscriptEdit',
  transcriptBufferSeconds: 60,
  status: 'cancelled',
}

describe('ExaminationOfficerExamDetailPage setup read-only mode', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(officialExamService.getSessions).mockResolvedValue([sessionFixture])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([])
    vi.mocked(officialExamService.getEnrollmentEstimate).mockResolvedValue(null as never)
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([])
    vi.mocked(officialExamService.getBusySchedules).mockResolvedValue([])
    vi.mocked(officialExamService.getShiftStaff).mockResolvedValue({
      proctors: [],
      examiners: [],
    } as never)
    vi.mocked(examPreparationService.list).mockResolvedValue([])
    vi.mocked(classService.listSemesters).mockResolvedValue([
      {
        id: 'semester-1',
        code: 'FA26',
        name: 'Fall 2026',
        startDate: '2026-09-01',
        endDate: '2099-12-31',
        isActive: true,
      },
    ])
    vi.mocked(deadLetterQueueService.listForExaminationOfficer).mockResolvedValue([])
  })

  it.each([
    { status: 'cancelled', explanation: /Đợt thi đã bị hủy\. Bước 1–4 chỉ xem/i },
    { status: 'concluded', explanation: /Đợt thi đã kết thúc\. Bước 1–4 chỉ xem/i },
  ])('locks steps 1–4 for a $status session while leaving step 5 enabled', async ({ status, explanation }) => {
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      { ...sessionFixture, status },
    ])
    render(
      <MemoryRouter initialEntries={[`/examination-officer/exams/${sessionFixture.id}?step=1`]}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText(explanation)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Thêm thí sinh' })).toBeDisabled())

    for (const stepName of ['Tạo Ca & Phòng', 'Yêu cầu & Nhận đề', 'Phân bổ & Phát đề']) {
      fireEvent.click(screen.getByRole('tab', { name: new RegExp(stepName) }))
      await waitFor(() => expect(document.querySelector('fieldset')).toBeDisabled())
    }

    fireEvent.click(screen.getByRole('tab', { name: /Giám sát & Công bố/ }))
    await waitFor(() => expect(document.querySelector('fieldset')).toBeEnabled())
    expect(screen.getByText(/Bước 5 · Điều khiển & Giám sát trực tiếp/)).toBeInTheDocument()
  })

  it('locks setup for a closed semester and keeps the aftercare step usable', async () => {
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      { ...sessionFixture, status: 'scheduled' },
    ])
    vi.mocked(classService.listSemesters).mockResolvedValue([
      {
        id: 'semester-1',
        code: 'FA26',
        name: 'Fall 2026',
        startDate: '2026-09-01',
        endDate: '2000-12-31',
        isActive: true,
      },
    ])

    render(
      <MemoryRouter initialEntries={[`/examination-officer/exams/${sessionFixture.id}?step=1`]}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText(/Học kỳ đã đóng\. Bước 1–4 chỉ xem/i)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Thêm thí sinh' })).toBeDisabled())

    fireEvent.click(screen.getByRole('tab', { name: /Giám sát & Công bố/ }))
    await waitFor(() => expect(document.querySelector('fieldset')).toBeEnabled())
    expect(screen.getByText(/Bước 5 · Điều khiển & Giám sát trực tiếp/)).toBeInTheDocument()
  })
})
