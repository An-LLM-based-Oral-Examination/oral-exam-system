import { ToastHost } from '@/components/common/toast'
import { MemoryRouter } from 'react-router-dom'
import { PendingIncidents } from '@/hooks/useIncidentCenter'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ExaminationOfficerGradeSelectorPage } from '../ExaminationOfficerGradeSelectorPage'
import { ExaminationOfficerMonitorSelectorPage } from '../ExaminationOfficerMonitorSelectorPage'
import { ExaminationOfficerDlqPage } from '../ExaminationOfficerDlqPage'
import { classService } from '@/services/class.service'
import { officialExamService } from '@/services/officialExam.service'
import { deadLetterQueueService } from '@/services/deadLetterQueue.service'
import type { SemesterOption } from '@/types/class.types'
import type { ExamShift, OfficialExamSession } from '@/types/officialExam.types'

vi.mock('@/services/class.service', () => ({
  classService: {
    listSemesters: vi.fn(),
  },
}))

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getShifts: vi.fn(),
    getSessions: vi.fn(),
  },
}))

vi.mock('@/services/deadLetterQueue.service', () => ({
  deadLetterQueueService: {
    listForExaminationOfficer: vi.fn(),
    replayForExaminationOfficer: vi.fn(),
    resolveForExaminationOfficer: vi.fn(),
  },
}))

const mockListSemesters = vi.mocked(classService.listSemesters)
const mockGetShifts = vi.mocked(officialExamService.getShifts)
const mockGetSessions = vi.mocked(officialExamService.getSessions)
const mockListDlq = vi.mocked(deadLetterQueueService.listForExaminationOfficer)

const semestersFixture: SemesterOption[] = [
  {
    id: 'sem-su26',
    code: 'SU26',
    name: 'Summer 2026',
    startDate: '2026-05-01',
    endDate: '2026-08-31',
    isActive: false,
  },
  {
    id: 'sem-fa26',
    code: 'FA26',
    name: 'Fall 2026',
    startDate: '2026-09-01',
    endDate: '2026-12-31',
    isActive: true,
  },
]

const sessionsFixture: OfficialExamSession[] = [
  {
    id: 'sess-fa26',
    courseId: 'c1',
    semesterId: 'sem-fa26',
    title: 'PRN231 · FA26',
    examDate: '2026-11-20',
    hasFollowUp: false,
    maxFollowUpQuestions: 0,
    examInputMode: 'VoiceOnly',
    transcriptBufferSeconds: 30,
    status: 'scheduled',
  },
  {
    id: 'sess-su26',
    courseId: 'c1',
    semesterId: 'sem-su26',
    title: 'PRN231 · SU26',
    examDate: '2026-08-15',
    hasFollowUp: false,
    maxFollowUpQuestions: 0,
    examInputMode: 'VoiceOnly',
    transcriptBufferSeconds: 30,
    status: 'completed',
  },
]

function makeShift(overrides: Partial<ExamShift>): ExamShift {
  return {
    id: 'shift-1',
    sessionId: 'sess-fa26',
    shiftName: 'Ca 1',
    roomLab: 'Lab 101',
    startTime: '2026-11-20T08:00:00.000Z',
    endTime: '2026-11-20T09:30:00.000Z',
    proctorUserId: 'p1',
    examinerUserId: 'e1',
    proctorName: 'GT 1',
    examinerName: 'GK 1',
    status: 'scheduled',
    isGradesPublished: false,
    ...overrides,
  }
}

describe('EO GradeSelector, MonitorSelector & DLQ UX upgrades', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockListSemesters.mockResolvedValue(semestersFixture)
    mockGetSessions.mockResolvedValue(sessionsFixture)
    mockGetShifts.mockResolvedValue([])
    mockListDlq.mockResolvedValue([])
  })

  it('GradeSelector auto-activates Chờ công bố tab, displays badges & sorts unpublished -> in_progress -> scheduled -> published', async () => {
    mockGetShifts.mockResolvedValue([
      makeShift({
        id: 's-pub',
        shiftName: 'Ca Đã Công Bố',
        status: 'completed',
        isGradesPublished: true,
      }),
      makeShift({
        id: 's-sched',
        shiftName: 'Ca Sắp Thi',
        status: 'scheduled',
        isGradesPublished: false,
      }),
      makeShift({
        id: 's-live',
        shiftName: 'Ca Đang Diễn Ra',
        status: 'in_progress',
        isGradesPublished: false,
      }),
      makeShift({
        id: 's-ready',
        gradingFinalizedAt: '2026-11-20T10:00:00Z',
        shiftName: 'Ca Chờ Công Bố',
        status: 'completed',
        isGradesPublished: false,
      }),
    ])

    render(
      <MemoryRouter>
        <ExaminationOfficerGradeSelectorPage />
      </MemoryRouter>,
    )

    // Auto-selects Chờ công bố tab because unpublished count = 1
    expect(await screen.findByText('Ca Chờ Công Bố')).toBeInTheDocument()
    expect(screen.getAllByText('Chờ công bố').length).toBeGreaterThanOrEqual(2)
    expect(screen.queryByText('Ca Đã Công Bố')).not.toBeInTheDocument()

    const unpublishedTab = screen.getByRole('tab', { name: /Chờ công bố/i })
    expect(unpublishedTab).toHaveAttribute('aria-selected', 'true')

    // Switch to Tất cả tab -> verify priority order & clear publication labels
    fireEvent.click(screen.getByRole('tab', { name: /Tất cả/i }))
    const headings = (await screen.findAllByRole('heading', { level: 3 })).map((h) => h.textContent)
    expect(headings).toEqual(['Ca Chờ Công Bố', 'Ca Đang Diễn Ra', 'Ca Sắp Thi', 'Ca Đã Công Bố'])
    expect(screen.getAllByText('Đang thi').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('Đã công bố').length).toBeGreaterThanOrEqual(2)
  })

  it('GradeSelector keeps work-focused tabs, filters other statuses from a secondary menu and shows compact shift details', async () => {
    const longShiftName = 'PRN231 V4.1 Kiosk Live Shift 599089 — Ca thi kiểm tra dài'
    mockGetShifts.mockResolvedValue([
      makeShift({
        id: 's-live-long',
        shiftName: longShiftName,
        roomLab: 'Lab K89',
        startTime: '2026-11-20T08:00:00.000Z',
        endTime: '2026-11-20T09:30:00.000Z',
        status: 'in_progress',
        assignedTicketsCount: 2,
      }),
      makeShift({
        id: 's-scheduled',
        shiftName: 'Ca đã lên lịch',
        status: 'scheduled',
      }),
    ])

    render(
      <MemoryRouter>
        <ExaminationOfficerGradeSelectorPage />
      </MemoryRouter>,
    )

    expect(await screen.findByRole('heading', { name: longShiftName })).toBeInTheDocument()
    expect(screen.getByText('Phòng Lab K89')).toBeInTheDocument()
    expect(screen.getByText('2 thí sinh đã xếp')).toBeInTheDocument()
    expect(screen.getAllByText(/20\/11\/2026/).length).toBeGreaterThan(0)
    expect(screen.getByRole('tab', { name: /Chờ công bố/ })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Chờ hậu kiểm/ })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Đã công bố/ })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Tất cả/ })).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /Đang thi/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /Đã lên lịch/ })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Trạng thái khác' }))
    fireEvent.click(screen.getByRole('option', { name: 'Đang thi · 1' }))

    expect(screen.getByRole('heading', { name: longShiftName })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Ca đã lên lịch' })).not.toBeInTheDocument()
  })

  it('GradeSelector falls back to ALL semesters with notice when current semester has 0 shifts', async () => {
    mockGetShifts.mockResolvedValue([
      makeShift({
        id: 's-old-ready',
        sessionId: 'sess-su26',
        shiftName: 'Ca Kỳ Cũ Chờ Công Bố',
        startTime: '2026-08-15T08:00:00.000Z',
        endTime: '2026-08-15T09:30:00.000Z',
        status: 'completed',
        isGradesPublished: false,
      }),
    ])

    render(
      <MemoryRouter>
        <ToastHost />
        <ExaminationOfficerGradeSelectorPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Ca Kỳ Cũ Chờ Công Bố')).toBeInTheDocument()
    expect(
      screen.getByText(/Kỳ FA26 chưa có ca thi — đang hiển thị tất cả học kỳ/i),
    ).toBeInTheDocument()
  })

  it('MonitorSelector auto-activates Đang diễn ra tab and sorts in_progress -> nearest scheduled -> completed', async ({ onTestFinished }) => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-06T08:15:00Z'))
    onTestFinished(() => clock.mockRestore())
    mockGetShifts.mockResolvedValue([
      makeShift({
        id: 'm-done',
        shiftName: 'Ca Hoàn Tất',
        status: 'completed',
        startTime: '2026-11-10T08:00:00.000Z',
      }),
      makeShift({
        id: 'm-far',
        shiftName: 'Ca Lên Lịch Xa',
        status: 'scheduled',
        startTime: '2026-12-30T08:00:00.000Z',
      }),
      makeShift({
        id: 'm-near',
        shiftName: 'Ca Lên Lịch Gần',
        status: 'scheduled',
        startTime: '2026-12-07T08:00:00.000Z',
      }),
      makeShift({
        id: 'm-live',
        shiftName: 'Ca Đang Giám Sát',
        status: 'in_progress',
        startTime: '2026-12-06T08:00:00.000Z',
      }),
    ])

    render(
      <MemoryRouter>
        <ExaminationOfficerMonitorSelectorPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Ca Đang Giám Sát')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Đang diễn ra/i })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByText('Ca Hoàn Tất')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: /Tất cả/i }))
    expect(screen.getAllByText(/^Ca /).map((el) => el.textContent)).toEqual([
      'Ca Đang Giám Sát', 'Ca Lên Lịch Gần', 'Ca Lên Lịch Xa', 'Ca Hoàn Tất',
    ])
  })

  it('prioritizes impact then wait time and links to the exact shift even with identical room names', async () => {
    mockGetShifts.mockResolvedValue(['A', 'B', 'C', 'D'].map((id) =>
      makeShift({ id, shiftName: 'Ca ' + id, roomLab: 'LAB 1', status: 'in_progress' }),
    ))
    const issue = { roomLab: 'LAB 1', seatNumber: 1, kind: 'SESSION_INTERRUPTED', queuedAt: '2026-12-06T08:12:00Z' }
    render(
      <MemoryRouter initialEntries={['/examination-officer/monitor?semester=ALL']}>
        <PendingIncidents.Provider value={[
          { ...issue, id: '1', shiftId: 'B' },
          { ...issue, id: '2', shiftId: 'C', queuedAt: '2026-12-06T08:10:00Z' },
          { ...issue, id: '3', shiftId: 'D', kind: 'DISCIPLINE' },
          { ...issue, id: '4', shiftId: 'D', kind: 'UPLOAD_PENDING' },
        ]}>
          <ExaminationOfficerMonitorSelectorPage />
        </PendingIncidents.Provider>
      </MemoryRouter>,
    )
    await screen.findByText('Ca D')
    expect(screen.getAllByText(/^Ca [A-D]$/).map((el) => el.textContent)).toEqual(['Ca D', 'Ca C', 'Ca B', 'Ca A'])
    expect(screen.getAllByRole('heading', { level: 3, name: /LAB 1/ })).toHaveLength(4)
    expect(screen.getByText('0 sự cố chờ xử lý')).toBeInTheDocument()
    const link = screen.getByRole('link', { name: '2 sự cố chờ xử lý' }) as HTMLAnchorElement
    expect(Object.fromEntries(new URL(link.href).searchParams)).toMatchObject({ tab: 'incidents', shiftId: 'D' })
  })

  it('refreshes stale room status when a newly opened room sends its first request', async () => {
    const a = makeShift({ id: 'A', shiftName: 'Ca A', status: 'in_progress' })
    const b = makeShift({ id: 'B', shiftName: 'Ca B', status: 'scheduled' })
    mockGetShifts.mockResolvedValueOnce([a, b]).mockResolvedValue([a, { ...b, status: 'in_progress' }])
    const issue = { id: '1', shiftId: 'B', roomLab: 'LAB 1', seatNumber: 1, kind: 'SESSION_INTERRUPTED', queuedAt: '2026-12-06T08:12:00Z' }
    const page = (items: typeof issue[]) => (
      <MemoryRouter initialEntries={['/examination-officer/monitor?semester=ALL']}>
        <PendingIncidents.Provider value={items}>
          <ExaminationOfficerMonitorSelectorPage />
        </PendingIncidents.Provider>
      </MemoryRouter>
    )
    const { rerender } = render(page([]))
    await screen.findByText('Ca A')
    expect(screen.queryByText('Ca B')).toBeNull()
    rerender(page([issue]))
    await screen.findByText('Ca B')
    expect(screen.getAllByText(/^Ca [AB]$/)[0]).toHaveTextContent('Ca B')
  })

  it('MonitorSelector composes academic-program filtering with semester and status counts', async () => {
    mockGetSessions.mockResolvedValue([
      {
        ...sessionsFixture[0],
        academicProgramId: 'program-se',
        academicProgramCode: 'SE',
        academicProgramName: 'Software Engineering',
      },
      {
        ...sessionsFixture[0],
        id: 'sess-ent',
        courseId: 'c2',
        title: 'ENT104 · Thi thật',
        academicProgramId: 'program-ent',
        academicProgramCode: 'ENT',
        academicProgramName: 'English Studies',
      },
    ])
    mockGetShifts.mockResolvedValue([
      makeShift({ id: 'shift-se', sessionId: 'sess-fa26', shiftName: 'Ca ngành SE' }),
      makeShift({ id: 'shift-ent', sessionId: 'sess-ent', shiftName: 'Ca ngành ENT' }),
    ])

    render(
      <MemoryRouter>
        <ExaminationOfficerMonitorSelectorPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Ca ngành SE')).toBeInTheDocument()
    expect(screen.getByText('Ca ngành ENT')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: /Tất cả/ }))
    const programFilter = screen.getByRole('button', { name: 'Lọc theo ngành' })
    fireEvent.click(programFilter)
    fireEvent.click(await screen.findByRole('option', { name: 'SE · Software Engineering' }))

    expect(screen.getByText('Ca ngành SE')).toBeInTheDocument()
    expect(screen.queryByText('Ca ngành ENT')).not.toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Tất cả\s*1/ })).toBeInTheDocument()
  })

  it('DlqPage uses StatusTabs defaulting to pending and loads resolved/all on tab click', async () => {
    mockListDlq.mockResolvedValue([
      {
        id: 'dlq-1',
        taskType: 'OFFICIAL_GRADING',
        payloadJson: JSON.stringify({ studentCode: 'SE180001' }),
        errorMessage: 'Timeout',
        retryCount: 3,
        status: 'pending',
        createdAt: '2026-11-20T09:00:00.000Z',
        resolvedAt: null,
      },
    ])

    render(<ExaminationOfficerDlqPage />)

    expect(await screen.findByText('MSSV: SE180001')).toBeInTheDocument()
    const pendingBtn = screen.getByRole('tab', { name: /Chờ xử lý/i })
    expect(pendingBtn).toHaveAttribute('aria-selected', 'true')
    expect(pendingBtn).toHaveTextContent('1')
    expect(mockListDlq).toHaveBeenCalledWith()

    const resolvedBtn = screen.getByRole('tab', { name: /Đã xử lý/i })
    fireEvent.click(resolvedBtn)
    expect(resolvedBtn).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByText('MSSV: SE180001')).not.toBeInTheDocument()

    const allBtn = screen.getByRole('tab', { name: /Tất cả/i })
    fireEvent.click(allBtn)
    expect(allBtn).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByText('MSSV: SE180001')).toBeInTheDocument()
  })

  it('wraps SearchField with relative parent and applies rounded-xl eoUi.inputField in GradeSelector and MonitorSelector', async () => {
    mockGetShifts.mockResolvedValue([makeShift({ id: 's-wrap-1', shiftName: 'Ca Kiểm Tra' })])

    const { container: gradeContainer, unmount: unmountGrade } = render(
      <MemoryRouter>
        <ExaminationOfficerGradeSelectorPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Ca Kiểm Tra')).toBeInTheDocument()
    const gradeSearch = gradeContainer.querySelector('input[type="search"]')
    expect(gradeSearch).not.toBeNull()
    expect(gradeSearch).toHaveClass('rounded-xl')
    expect(gradeSearch?.parentElement).toHaveClass('relative')
    unmountGrade()

    const { container: monitorContainer } = render(
      <MemoryRouter>
        <ExaminationOfficerMonitorSelectorPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Ca Kiểm Tra')).toBeInTheDocument()
    const monitorSearch = monitorContainer.querySelector('input[type="search"]')
    expect(monitorSearch).not.toBeNull()
    expect(monitorSearch).toHaveClass('rounded-xl')
    expect(monitorSearch?.parentElement).toHaveClass('relative')
  })

  it('MonitorSelector reset button clears search query when search yields 0 matches', async () => {
    mockGetShifts.mockResolvedValue([makeShift({ id: 's-search-1', shiftName: 'Ca Sáng PRN' })])

    render(
      <MemoryRouter>
        <ExaminationOfficerMonitorSelectorPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Ca Sáng PRN')).toBeInTheDocument()
    const searchInput = screen.getByRole('searchbox', { name: /Tìm kiếm ca thi/i }) as HTMLInputElement
    fireEvent.change(searchInput, { target: { value: 'KHONG_KHOP_999' } })

    expect(await screen.findByText('Không tìm thấy ca thi phù hợp')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Xem tất cả ca thi' })).toBeNull()
    fireEvent.change(searchInput, { target: { value: '' } })

    expect(searchInput.value).toBe('')
    expect(await screen.findByText('Ca Sáng PRN')).toBeInTheDocument()
  })

  it('DlqPage clears previous tab tasks immediately when switching tabs and does not render EmptyState on error', async () => {
    mockListDlq
      .mockResolvedValueOnce([
        {
          id: 'dlq-pending-1',
          taskType: 'OFFICIAL_GRADING',
          payloadJson: JSON.stringify({ studentCode: 'SE180777' }),
          errorMessage: 'Timeout',
          retryCount: 3,
          status: 'pending',
          createdAt: '2026-11-20T09:00:00.000Z',
          resolvedAt: null,
        },
      ])
      .mockRejectedValueOnce(new Error('Network fail'))

    render(<ExaminationOfficerDlqPage />)

    expect(await screen.findByText('MSSV: SE180777')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Làm mới/i }))

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.queryByText('MSSV: SE180777')).not.toBeInTheDocument()
    expect(screen.queryByText('Không có bài chấm chờ xử lý')).not.toBeInTheDocument()
  })
})
