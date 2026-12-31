import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ExaminationOfficerAppealCoursesPage } from '../ExaminationOfficerAppealCoursesPage'
import { appealsService } from '@/services/appeals.service'
import { classService } from '@/services/class.service'
import { officialExamService } from '@/services/officialExam.service'
import type { Appeal } from '@/types/appeal.types'
import type { OfficialExamSession } from '@/types/officialExam.types'

vi.mock('@/services/appeals.service', () => ({
  appealsService: { list: vi.fn() },
}))

vi.mock('@/services/class.service', () => ({
  classService: { listSemesters: vi.fn() },
}))

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: { getSessions: vi.fn() },
}))

function makeAppeal(id: string, sessionId: string, status: string): Appeal {
  return {
    id,
    ticketId: `ticket-${id}`,
    studentId: `student-${id}`,
    studentCode: `SE-${id}`,
    studentName: `Student ${id}`,
    sessionId,
    sessionTitle: `Legacy title ${id}`,
    submissionId: null,
    reason: 'Confidential reason should not be shown on the course list.',
    status,
    assignedTo: null,
    assignedToName: '',
    reviewedBy: null,
    reviewedByName: null,
    decision: null,
    originalScore: 6,
    proposedScore: null,
    reviewNotes: null,
    decisionNotes: null,
    createdAt: '2026-11-01T08:00:00Z',
    updatedAt: '2026-11-01T08:00:00Z',
    resolvedAt: null,
  }
}

function makeSession(
  id: string,
  courseId: string,
  courseCode: string,
  courseName: string,
  semesterId: string,
): OfficialExamSession {
  return {
    id,
    courseId,
    courseCode,
    courseName,
    semesterId,
    title: 'Official exam',
    examDate: '2026-11-01T08:00:00Z',
    hasFollowUp: false,
    maxFollowUpQuestions: 0,
    examInputMode: 'VOICE',
    transcriptBufferSeconds: 0,
    status: 'COMPLETED',
  }
}

function LocationProbe() {
  const location = useLocation()
  return <output data-testid="location">{location.pathname}{location.search}</output>
}

describe('ExaminationOfficerAppealCoursesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(appealsService.list).mockResolvedValue([
      makeAppeal('1', 'session-fa-1', 'SUBMITTED_TO_EXAM_OFFICE'),
      makeAppeal('2', 'session-fa-2', 'SUBMITTED_TO_EXAM_OFFICE'),
      makeAppeal('3', 'session-sp', 'REGRADED_BY_LECTURER'),
      makeAppeal('4', 'session-done', 'APPROVED'),
      makeAppeal('5', 'session-missing', 'SUBMITTED_TO_EXAM_OFFICE'),
    ])
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      makeSession('session-fa-1', 'course-swd', 'SWD392', 'Software Architecture', 'semester-fa'),
      makeSession('session-fa-2', 'course-swd', 'SWD392', 'Software Architecture', 'semester-fa'),
      makeSession('session-sp', 'course-swd', 'SWD392', 'Software Architecture', 'semester-sp'),
      makeSession('session-done', 'course-prn', 'PRN231', '.NET Backend', 'semester-fa'),
    ])
    vi.mocked(classService.listSemesters).mockResolvedValue([
      { id: 'semester-fa', code: 'FA26', name: 'Fall 2026', startDate: '', endDate: '', isActive: true },
      { id: 'semester-sp', code: 'SP26', name: 'Spring 2026', startDate: '', endDate: '', isActive: false },
    ])
  })

  it('shows course groups before student records, keeps semester groups separate, and routes from a course card', async () => {
    render(
      <MemoryRouter initialEntries={['/examination-officer/appeals']}>
        <LocationProbe />
        <Routes>
          <Route path="/examination-officer/appeals" element={<ExaminationOfficerAppealCoursesPage />} />
          <Route path="/examination-officer/appeals/courses/:courseId" element={<p>Course detail destination</p>} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByRole('heading', { name: 'Phúc khảo theo môn học' })).toBeInTheDocument()
    expect(screen.getByText(/Có 1 đơn chưa đối chiếu được môn/)).toBeInTheDocument()
    const semesterFilter = screen.getByRole('button', { name: 'Lọc theo học kỳ' })
    expect(semesterFilter).toHaveTextContent('FA26 · Fall 2026')
    fireEvent.click(semesterFilter)
    fireEvent.click(await screen.findByRole('option', { name: 'Tất cả học kỳ' }))
    expect(screen.getAllByRole('link', { name: /SWD392/ })).toHaveLength(2)
    expect(screen.getByRole('link', { name: /PRN231/ })).toBeInTheDocument()
    expect(screen.queryByText('Student 1')).not.toBeInTheDocument()
    expect(screen.queryByText(/Confidential reason/)).not.toBeInTheDocument()

    const courseLink = screen.getAllByRole('link', { name: /SWD392.*Software Architecture/ })
      .find((link) => link.getAttribute('href')?.includes('semesterId=semester-fa'))
    expect(courseLink).toBeDefined()
    fireEvent.click(courseLink as HTMLElement)
    await waitFor(() => {
      expect(screen.getByTestId('location')).toHaveTextContent(
        '/examination-officer/appeals/courses/course-swd?semesterId=semester-fa',
      )
    })
  })

  it('filters the cards by course, semester, and status while retaining the busiest course first', async () => {
    render(
      <MemoryRouter>
        <ExaminationOfficerAppealCoursesPage />
      </MemoryRouter>,
    )

    const courseLinks = await screen.findAllByRole('link', { name: /SWD392|PRN231/ })
    expect(courseLinks[0]).toHaveAccessibleName(/SWD392.*Chờ phân công.*2/)

    fireEvent.click(screen.getByRole('button', { name: 'Lọc theo học kỳ' }))
    fireEvent.click(await screen.findByRole('option', { name: 'SP26 · Spring 2026' }))
    expect(screen.getAllByRole('link', { name: /SWD392/ })).toHaveLength(1)
    expect(screen.queryByRole('link', { name: /PRN231/ })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Lọc theo học kỳ' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Tất cả học kỳ' }))
    fireEvent.click(within(screen.getByRole('tablist', { name: 'Lọc trạng thái phúc khảo' })).getByRole('tab', { name: /Chờ phân công/ }))
    expect(screen.getAllByRole('link', { name: /SWD392/ })).toHaveLength(1)
    expect(screen.getByRole('link', { name: /SWD392.*FA26/ })).toBeInTheDocument()
  })

  it('filters appeal course groups by academic program without changing the course grouping', async () => {
    vi.mocked(appealsService.list).mockResolvedValue([
      {
        ...makeAppeal('se-appeal', 'session-fa-1', 'SUBMITTED_TO_EXAM_OFFICE'),
        academicProgramId: 'program-se',
        academicProgramCode: 'SE',
        academicProgramName: 'Software Engineering',
      },
      {
        ...makeAppeal('ent-appeal', 'session-done', 'ASSIGNED_TO_LECTURER'),
        academicProgramId: 'program-ent',
        academicProgramCode: 'ENT',
        academicProgramName: 'English Studies',
      },
    ])
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      makeSession('session-fa-1', 'course-swd', 'SWD392', 'Software Architecture', 'semester-fa'),
      makeSession('session-done', 'course-prn', 'PRN231', 'English Preparation', 'semester-fa'),
    ])

    render(
      <MemoryRouter>
        <ExaminationOfficerAppealCoursesPage />
      </MemoryRouter>,
    )

    expect(await screen.findByRole('link', { name: /SWD392/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /PRN231/ })).toBeInTheDocument()
    const programFilter = screen.getByRole('button', { name: 'Lọc theo ngành' })
    fireEvent.click(programFilter)
    fireEvent.click(await screen.findByRole('option', { name: 'ENT · English Studies' }))

    expect(screen.queryByRole('link', { name: /SWD392/ })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /PRN231/ })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /^Tất cả\s*1$/ })).toBeInTheDocument()
  })

  it('labels a cancelled-only course accurately and keeps semester filtering available when semester lookup fails', async () => {
    vi.mocked(appealsService.list).mockResolvedValue([
      makeAppeal('cancelled-only', 'session-done', 'CANCELLED'),
    ])
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      makeSession('session-done', 'course-prn', 'PRN231', 'Đồ án tốt nghiệp', 'semester-fa'),
    ])
    vi.mocked(classService.listSemesters).mockRejectedValue(new Error('Semester service unavailable'))

    render(
      <MemoryRouter initialEntries={['/examination-officer/appeals']}>
        <ExaminationOfficerAppealCoursesPage />
      </MemoryRouter>,
    )

    const courseCard = await screen.findByRole('link', { name: /PRN231.*Đã hủy: 1/ })
    expect(within(courseCard).getByText('1 đơn đã hủy')).toBeInTheDocument()
    expect(within(courseCard).queryByText(/0 \/ 0/)).not.toBeInTheDocument()
    const semesterButton = screen.getByRole('button', { name: 'Lọc theo học kỳ' })
    expect(semesterButton).toHaveTextContent('Tất cả học kỳ')
    fireEvent.click(semesterButton)
    expect(await screen.findByRole('option', { name: /Kỳ semester/ })).toBeInTheDocument()
    fireEvent.click(semesterButton)

    fireEvent.change(screen.getByLabelText('Tìm mã môn hoặc tên môn'), { target: { value: 'Do an' } })
    expect(courseCard).toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('tablist', { name: 'Lọc trạng thái phúc khảo' })).getByRole('tab', { name: /^Đã hoàn tất\d+$/ }))
    expect(screen.queryByRole('link', { name: /PRN231/ })).not.toBeInTheDocument()
  })

  it('shows final decisions as completed and keeps in-progress appeals out of the completed filter', async () => {
    vi.mocked(appealsService.list).mockResolvedValue([
      makeAppeal('assigned-1', 'session-fa-1', 'ASSIGNED_TO_LECTURER'),
      makeAppeal('assigned-2', 'session-fa-1', 'ASSIGNED_TO_LECTURER'),
      makeAppeal('done-1', 'session-fa-1', 'APPROVED'),
      makeAppeal('done-2', 'session-done', 'REJECTED'),
    ])
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      makeSession('session-fa-1', 'course-swd', 'SWD392', 'Software Architecture', 'semester-fa'),
      makeSession('session-done', 'course-prn', 'PRN231', '.NET Backend', 'semester-fa'),
    ])

    render(
      <MemoryRouter initialEntries={['/examination-officer/appeals']}>
        <ExaminationOfficerAppealCoursesPage />
      </MemoryRouter>,
    )

    const swdCard = await screen.findByRole('link', { name: /SWD392.*Đang chấm lại: 2/ })
    expect(within(swdCard).getByText('Đã hoàn tất 1 / 3 đơn')).toBeInTheDocument()
    expect(within(swdCard).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '33')
    expect(screen.getByRole('link', { name: /PRN231.*Đã hoàn tất/ })).toBeInTheDocument()

    const statusTabs = screen.getByRole('tablist', { name: 'Lọc trạng thái phúc khảo' })
    fireEvent.click(within(statusTabs).getByRole('tab', { name: /Đang chấm lại/ }))
    expect(screen.getByRole('link', { name: /SWD392/ })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /PRN231/ })).not.toBeInTheDocument()

    fireEvent.click(within(statusTabs).getByRole('tab', { name: /^Đã hoàn tất\d+$/ }))
    expect(screen.getByRole('link', { name: /PRN231/ })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /SWD392/ })).not.toBeInTheDocument()
  })

  it('lists unmatched appeals cleanly without showing contradictory empty copy or confidential reasons', async () => {
    vi.mocked(appealsService.list).mockResolvedValue([
      makeAppeal('unmatched-1', 'session-missing', 'SUBMITTED_TO_EXAM_OFFICE'),
    ])
    vi.mocked(officialExamService.getSessions).mockResolvedValue([])

    render(
      <MemoryRouter initialEntries={['/examination-officer/appeals']}>
        <ExaminationOfficerAppealCoursesPage />
      </MemoryRouter>,
    )

    expect(
      await screen.findByText(/Có 1 đơn chưa đối chiếu được môn hoặc học kỳ/i),
    ).toBeInTheDocument()
    expect(screen.getByText(/SE-unmatched-1 · Student unmatched-1/)).toBeInTheDocument()
    expect(screen.getByText('Legacy title unmatched-1')).toBeInTheDocument()
    expect(screen.queryByText(/Confidential reason/)).not.toBeInTheDocument()
    expect(screen.queryByText('Chưa có đơn phúc khảo')).not.toBeInTheDocument()
    expect(screen.getByText('Chưa có môn học nào khớp với đơn phúc khảo')).toBeInTheDocument()
  })
})
