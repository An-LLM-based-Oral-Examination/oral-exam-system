import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RequestSemesterPreparationDialog } from '../RequestSemesterPreparationDialog'
import { resolveDefaultExamDate } from '../eoFormatters'
import { officialExamService } from '@/services/officialExam.service'
import { examPreparationService } from '@/services/examPreparation.service'

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getEligibleCourses: vi.fn(),
    batchCreateSessions: vi.fn(),
    getSessions: vi.fn(),
    createSession: vi.fn(),
  },
}))

vi.mock('@/services/examPreparation.service', () => ({
  examPreparationService: {
    request: vi.fn(),
  },
}))

vi.mock('@/services/class.service', () => ({
  classService: {
    listSemesterCourseOfferings: vi.fn(),
  },
}))

const semester = {
  id: 'sem-1',
  code: 'FA26',
  name: 'Fall 2026',
  startDate: '2026-09-01',
  endDate: '2099-12-31',
  isActive: true,
}

describe('RequestSemesterPreparationDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(officialExamService.getEligibleCourses).mockResolvedValue([
      {
        courseId: 'course-1',
        courseCode: 'SWD392',
        courseName: 'Software Architecture',
        semesterId: 'sem-1',
        semesterCode: 'FA26',
        activeClassCount: 2,
        eligibleStudentCount: 40,
        maxStudentsPerRoom: 24,
        recommendedRoomCount: 2,
        activeExamStructureId: null,
        activeExamStructureName: null,
        handedOverExamSetCount: 0,
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        existingSessionId: null,
        existingSessionTitle: null,
        existingSessionStatus: null,
        feSession: null,
        reSession: null,
      },
    ])
    vi.mocked(officialExamService.batchCreateSessions).mockResolvedValue({
      semesterId: 'sem-1',
      createdCount: 1,
      sessions: [
        {
          id: 'session-created-1',
          courseId: 'course-1',
          semesterId: 'sem-1',
          examAttemptType: 'FE',
          examStructureId: '',
          title: 'SWD392 · FA26 · Thi lần 1',
          examDate: '2099-11-20',
          hasFollowUp: false,
          maxFollowUpQuestions: 2,
          examInputMode: 'VoiceWithTranscriptEdit',
          transcriptBufferSeconds: 60,
          status: 'scheduled',
        },
      ],
    })
    vi.mocked(examPreparationService.request).mockResolvedValue({
      id: 'prep-1',
      sessionId: 'session-created-1',
      requiredSetCount: 2,
      deadline: '2099-11-15T10:00:00Z',
    })
  })

  it('allows requesting preparation early: auto-creates missing sessions via batchCreateSessions and requests all selected courses', async () => {
    const onCompleted = vi.fn()
    const onClose = vi.fn()

    vi.mocked(officialExamService.getEligibleCourses).mockResolvedValue([
      {
        courseId: 'course-1',
        courseCode: 'SWD392',
        courseName: 'Software Architecture',
        semesterId: 'sem-1',
        semesterCode: 'FA26',
        activeClassCount: 2,
        eligibleStudentCount: 40,
        maxStudentsPerRoom: 24,
        recommendedRoomCount: 2,
        activeExamStructureId: null,
        activeExamStructureName: null,
        handedOverExamSetCount: 0,
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        existingSessionId: 'session-ready-1',
        existingSessionTitle: 'SWD392 · FA26 · Thi lần 1',
        existingSessionStatus: 'scheduled',
        feSession: {
          sessionId: 'session-ready-1',
          title: 'SWD392 · FA26 · Thi lần 1',
          status: 'scheduled',
          candidateCount: 40,
          allocatedCount: 0,
        },
        reSession: null,
      },
      {
        courseId: 'course-2',
        courseCode: 'PRN231',
        courseName: 'Building Cross-Platform Apps',
        semesterId: 'sem-1',
        semesterCode: 'FA26',
        activeClassCount: 1,
        eligibleStudentCount: 24,
        maxStudentsPerRoom: 24,
        recommendedRoomCount: 1,
        activeExamStructureId: null,
        activeExamStructureName: null,
        handedOverExamSetCount: 0,
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        existingSessionId: null,
        existingSessionTitle: null,
        existingSessionStatus: null,
        feSession: null,
        reSession: null,
      },
    ])
    vi.mocked(officialExamService.batchCreateSessions).mockResolvedValue({
      semesterId: 'sem-1',
      createdCount: 1,
      sessions: [
        {
          id: 'session-created-2',
          courseId: 'course-2',
          semesterId: 'sem-1',
          examAttemptType: 'FE',
          examStructureId: '',
          title: 'PRN231 · FA26 · Thi lần 1',
          examDate: '2099-11-17',
          hasFollowUp: false,
          maxFollowUpQuestions: 2,
          examInputMode: 'VoiceWithTranscriptEdit',
          transcriptBufferSeconds: 60,
          status: 'scheduled',
        },
      ],
    })

    render(
      <RequestSemesterPreparationDialog
        open
        semesters={[semester]}
        defaultSemesterId="sem-1"
        sessions={[
          {
            id: 'session-ready-1',
            courseId: 'course-1',
            semesterId: 'sem-1',
            examAttemptType: 'FE',
            examStructureId: '',
            title: 'SWD392 · FA26 · Thi lần 1',
            examDate: '2099-11-20',
            hasFollowUp: false,
            maxFollowUpQuestions: 2,
            examInputMode: 'VoiceOnly',
            transcriptBufferSeconds: 60,
            status: 'scheduled',
            activeShiftCount: 2,
          },
        ]}
        preparations={[]}
        onClose={onClose}
        onCompleted={onCompleted}
      />,
    )

    expect(await screen.findByText('SWD392')).toBeInTheDocument()
    expect(screen.getByText('PRN231')).toBeInTheDocument()
    expect(screen.getByText(/2 ca · Sẵn sàng gửi/i)).toBeInTheDocument()
    expect(screen.getByText(/Tự tạo đợt & đặt đề sớm/i)).toBeInTheDocument()

    const checkboxes = screen.getAllByRole('checkbox')
    expect(checkboxes[0]).not.toBeDisabled()
    expect(checkboxes[0]).toBeChecked()
    expect(checkboxes[1]).not.toBeDisabled()
    expect(checkboxes[1]).toBeChecked()

    expect(screen.getByLabelText(/Số bộ đề \/ môn/i)).toHaveValue(24)
    const submitBtn = screen.getByRole('button', { name: /Gửi yêu cầu cho 2 môn/i })
    await waitFor(() => expect(submitBtn).toBeEnabled())

    fireEvent.change(screen.getByLabelText(/Hạn bàn giao bộ đề/i), {
      target: { value: '2099-11-15T17:00' },
    })
    fireEvent.click(submitBtn)

    await waitFor(() =>
      expect(officialExamService.batchCreateSessions).toHaveBeenCalledWith(
        'sem-1',
        expect.objectContaining({
          examAttemptType: 'FE',
          skipExisting: true,
          courses: [{ courseId: 'course-2' }],
        }),
      ),
    )
    await waitFor(() => expect(examPreparationService.request).toHaveBeenCalledTimes(2))
    expect(examPreparationService.request).toHaveBeenCalledWith(
      'session-ready-1',
      expect.objectContaining({ requiredSetCount: 24 }),
    )
    expect(examPreparationService.request).toHaveBeenCalledWith(
      'session-created-2',
      expect.objectContaining({ requiredSetCount: 24 }),
    )
    expect(onCompleted).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it('allows submit when semester courses have 0 shifts (early exam preparation request)', async () => {
    const onCompleted = vi.fn()
    const onClose = vi.fn()

    render(
      <RequestSemesterPreparationDialog
        open
        semesters={[semester]}
        defaultSemesterId="sem-1"
        sessions={[
          {
            id: 'session-no-shifts',
            courseId: 'course-1',
            semesterId: 'sem-1',
            examAttemptType: 'FE',
            examStructureId: '',
            title: 'SWD392 · FA26 · Thi lần 1',
            examDate: '2099-11-20',
            hasFollowUp: false,
            maxFollowUpQuestions: 2,
            examInputMode: 'VoiceOnly',
            transcriptBufferSeconds: 60,
            status: 'scheduled',
            activeShiftCount: 0,
          },
        ]}
        preparations={[]}
        onClose={onClose}
        onCompleted={onCompleted}
      />,
    )

    expect(await screen.findByText('SWD392')).toBeInTheDocument()
    expect(screen.getByText(/Đã mở đợt · Đặt đề sớm/i)).toBeInTheDocument()
    expect(screen.getByRole('checkbox')).not.toBeDisabled()
    expect(screen.getByRole('checkbox')).toBeChecked()

    fireEvent.change(screen.getByLabelText(/Hạn bàn giao bộ đề/i), {
      target: { value: '2099-11-15T17:00' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Gửi yêu cầu cho 1 môn/i }))

    await waitFor(() =>
      expect(examPreparationService.request).toHaveBeenCalledWith(
        'session-no-shifts',
        expect.objectContaining({ requiredSetCount: 20 }),
      ),
    )
    expect(officialExamService.batchCreateSessions).not.toHaveBeenCalled()
    expect(onCompleted).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it('allows requesting early when activeShiftCount is omitted on scheduled sessions', async () => {
    vi.mocked(officialExamService.getEligibleCourses).mockResolvedValue([
      {
        courseId: 'course-1',
        courseCode: 'SWD392',
        courseName: 'Software Architecture',
        semesterId: 'sem-1',
        semesterCode: 'FA26',
        activeClassCount: 2,
        eligibleStudentCount: 40,
        maxStudentsPerRoom: 24,
        recommendedRoomCount: 2,
        activeExamStructureId: null,
        activeExamStructureName: null,
        handedOverExamSetCount: 0,
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        existingSessionId: 'session-unknown-shifts',
        existingSessionTitle: 'SWD392 · FA26 · Thi lần 1',
        existingSessionStatus: 'scheduled',
        feSession: {
          sessionId: 'session-unknown-shifts',
          title: 'SWD392 · FA26 · Thi lần 1',
          status: 'scheduled',
          candidateCount: 40,
          allocatedCount: 0,
        },
        reSession: null,
      },
      {
        courseId: 'course-2',
        courseCode: 'PRN231',
        courseName: 'Building Cross-Platform Apps',
        semesterId: 'sem-1',
        semesterCode: 'FA26',
        activeClassCount: 1,
        eligibleStudentCount: 24,
        maxStudentsPerRoom: 24,
        recommendedRoomCount: 1,
        activeExamStructureId: null,
        activeExamStructureName: null,
        handedOverExamSetCount: 0,
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        existingSessionId: 'session-missing-in-prop',
        existingSessionTitle: 'PRN231 · FA26 · Thi lần 1',
        existingSessionStatus: 'scheduled',
        feSession: {
          sessionId: 'session-missing-in-prop',
          title: 'PRN231 · FA26 · Thi lần 1',
          status: 'scheduled',
          candidateCount: 24,
          allocatedCount: 0,
        },
        reSession: null,
      },
    ])

    render(
      <RequestSemesterPreparationDialog
        open
        semesters={[semester]}
        defaultSemesterId="sem-1"
        sessions={[
          {
            id: 'session-unknown-shifts',
            courseId: 'course-1',
            semesterId: 'sem-1',
            examAttemptType: 'FE',
            examStructureId: '',
            title: 'SWD392 · FA26 · Thi lần 1',
            examDate: '2099-11-20',
            hasFollowUp: false,
            maxFollowUpQuestions: 2,
            examInputMode: 'VoiceOnly',
            transcriptBufferSeconds: 60,
            status: 'scheduled',
          },
        ]}
        preparations={[]}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />,
    )

    expect(await screen.findByText('SWD392')).toBeInTheDocument()
    expect(screen.getByText('PRN231')).toBeInTheDocument()
    const checkboxes = screen.getAllByRole('checkbox')
    expect(checkboxes).toHaveLength(2)
    expect(checkboxes[0]).not.toBeDisabled()
    expect(checkboxes[0]).toBeChecked()
    expect(checkboxes[1]).not.toBeDisabled()
    expect(checkboxes[1]).toBeChecked()
    expect(screen.getAllByText(/Đã mở đợt · Đặt đề sớm/i)).toHaveLength(2)
    expect(screen.getByRole('button', { name: /Gửi yêu cầu cho 2 môn/i })).toBeEnabled()
  })

  it('excludes completed and cancelled sessions from selection even when activeShiftCount > 0', async () => {
    vi.mocked(officialExamService.getEligibleCourses).mockResolvedValue([
      {
        courseId: 'course-1',
        courseCode: 'SWD392',
        courseName: 'Software Architecture',
        semesterId: 'sem-1',
        semesterCode: 'FA26',
        activeClassCount: 2,
        eligibleStudentCount: 40,
        maxStudentsPerRoom: 24,
        recommendedRoomCount: 2,
        activeExamStructureId: null,
        activeExamStructureName: null,
        handedOverExamSetCount: 0,
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        existingSessionId: 'session-sched-1',
        existingSessionTitle: 'SWD392 · FA26 · Thi lần 1',
        existingSessionStatus: 'scheduled',
        feSession: {
          sessionId: 'session-sched-1',
          title: 'SWD392 · FA26 · Thi lần 1',
          status: 'scheduled',
          candidateCount: 40,
          allocatedCount: 0,
        },
        reSession: null,
      },
      {
        courseId: 'course-2',
        courseCode: 'PRN231',
        courseName: 'Building Cross-Platform Apps',
        semesterId: 'sem-1',
        semesterCode: 'FA26',
        activeClassCount: 1,
        eligibleStudentCount: 24,
        maxStudentsPerRoom: 24,
        recommendedRoomCount: 1,
        activeExamStructureId: null,
        activeExamStructureName: null,
        handedOverExamSetCount: 0,
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        existingSessionId: 'session-completed-2',
        existingSessionTitle: 'PRN231 · FA26 · Thi lần 1',
        existingSessionStatus: 'completed',
        feSession: {
          sessionId: 'session-completed-2',
          title: 'PRN231 · FA26 · Thi lần 1',
          status: 'completed',
          candidateCount: 24,
          allocatedCount: 24,
        },
        reSession: null,
      },
      {
        courseId: 'course-3',
        courseCode: 'SWP391',
        courseName: 'Software Project',
        semesterId: 'sem-1',
        semesterCode: 'FA26',
        activeClassCount: 1,
        eligibleStudentCount: 24,
        maxStudentsPerRoom: 24,
        recommendedRoomCount: 1,
        activeExamStructureId: null,
        activeExamStructureName: null,
        handedOverExamSetCount: 0,
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        existingSessionId: 'session-cancelled-3',
        existingSessionTitle: 'SWP391 · FA26 · Thi lần 1',
        existingSessionStatus: 'cancelled',
        feSession: {
          sessionId: 'session-cancelled-3',
          title: 'SWP391 · FA26 · Thi lần 1',
          status: 'cancelled',
          candidateCount: 24,
          allocatedCount: 0,
        },
        reSession: null,
      },
    ])

    render(
      <RequestSemesterPreparationDialog
        open
        semesters={[semester]}
        defaultSemesterId="sem-1"
        sessions={[
          {
            id: 'session-sched-1',
            courseId: 'course-1',
            semesterId: 'sem-1',
            examAttemptType: 'FE',
            examStructureId: '',
            title: 'SWD392 · FA26 · Thi lần 1',
            examDate: '2099-11-20',
            hasFollowUp: false,
            maxFollowUpQuestions: 2,
            examInputMode: 'VoiceOnly',
            transcriptBufferSeconds: 60,
            status: 'scheduled',
            activeShiftCount: 2,
          },
          {
            id: 'session-completed-2',
            courseId: 'course-2',
            semesterId: 'sem-1',
            examAttemptType: 'FE',
            examStructureId: '',
            title: 'PRN231 · FA26 · Thi lần 1',
            examDate: '2099-11-20',
            hasFollowUp: false,
            maxFollowUpQuestions: 2,
            examInputMode: 'VoiceOnly',
            transcriptBufferSeconds: 60,
            status: 'completed',
            activeShiftCount: 2,
          },
          {
            id: 'session-cancelled-3',
            courseId: 'course-3',
            semesterId: 'sem-1',
            examAttemptType: 'FE',
            examStructureId: '',
            title: 'SWP391 · FA26 · Thi lần 1',
            examDate: '2099-11-20',
            hasFollowUp: false,
            maxFollowUpQuestions: 2,
            examInputMode: 'VoiceOnly',
            transcriptBufferSeconds: 60,
            status: 'cancelled',
            activeShiftCount: 1,
          },
        ]}
        preparations={[]}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />,
    )

    expect(await screen.findByText('SWD392')).toBeInTheDocument()
    const checkboxes = screen.getAllByRole('checkbox')
    expect(checkboxes).toHaveLength(3)
    expect(checkboxes[0]).not.toBeDisabled()
    expect(checkboxes[0]).toBeChecked()
    expect(checkboxes[1]).toBeDisabled()
    expect(checkboxes[1]).not.toBeChecked()
    expect(checkboxes[2]).toBeDisabled()
    expect(checkboxes[2]).not.toBeChecked()
    expect(screen.getAllByText(/Đã qua giai đoạn chuẩn bị/i)).toHaveLength(2)

    fireEvent.change(screen.getByLabelText(/Hạn bàn giao bộ đề/i), {
      target: { value: '2099-11-15T17:00' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Gửi yêu cầu cho 1 môn/i }))

    await waitFor(() => expect(examPreparationService.request).toHaveBeenCalledTimes(1))
    expect(examPreparationService.request).toHaveBeenCalledWith(
      'session-sched-1',
      expect.objectContaining({ requiredSetCount: 20 }),
    )
  })

  it('falls back to activeShiftCountBySessionId and allows early preparation request when 0 shifts', async () => {
    vi.mocked(officialExamService.getEligibleCourses).mockResolvedValue([
      {
        courseId: 'course-1',
        courseCode: 'SWD392',
        courseName: 'Software Architecture',
        semesterId: 'sem-1',
        semesterCode: 'FA26',
        activeClassCount: 2,
        eligibleStudentCount: 40,
        maxStudentsPerRoom: 24,
        recommendedRoomCount: 2,
        activeExamStructureId: null,
        activeExamStructureName: null,
        handedOverExamSetCount: 0,
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        existingSessionId: 'session-fallback-ready',
        existingSessionTitle: 'SWD392 · FA26 · Thi lần 1',
        existingSessionStatus: 'scheduled',
        feSession: {
          sessionId: 'session-fallback-ready',
          title: 'SWD392 · FA26 · Thi lần 1',
          status: 'scheduled',
          candidateCount: 40,
          allocatedCount: 0,
        },
        reSession: null,
      },
      {
        courseId: 'course-2',
        courseCode: 'PRN231',
        courseName: 'Building Cross-Platform Apps',
        semesterId: 'sem-1',
        semesterCode: 'FA26',
        activeClassCount: 1,
        eligibleStudentCount: 24,
        maxStudentsPerRoom: 24,
        recommendedRoomCount: 1,
        activeExamStructureId: null,
        activeExamStructureName: null,
        handedOverExamSetCount: 0,
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        existingSessionId: 'session-fallback-zero',
        existingSessionTitle: 'PRN231 · FA26 · Thi lần 1',
        existingSessionStatus: 'scheduled',
        feSession: {
          sessionId: 'session-fallback-zero',
          title: 'PRN231 · FA26 · Thi lần 1',
          status: 'scheduled',
          candidateCount: 24,
          allocatedCount: 0,
        },
        reSession: null,
      },
    ])

    render(
      <RequestSemesterPreparationDialog
        open
        semesters={[semester]}
        defaultSemesterId="sem-1"
        sessions={[
          {
            id: 'session-fallback-ready',
            courseId: 'course-1',
            semesterId: 'sem-1',
            examAttemptType: 'FE',
            examStructureId: '',
            title: 'SWD392 · FA26 · Thi lần 1',
            examDate: '2099-11-20',
            hasFollowUp: false,
            maxFollowUpQuestions: 2,
            examInputMode: 'VoiceOnly',
            transcriptBufferSeconds: 60,
            status: 'scheduled',
          },
          {
            id: 'session-fallback-zero',
            courseId: 'course-2',
            semesterId: 'sem-1',
            examAttemptType: 'FE',
            examStructureId: '',
            title: 'PRN231 · FA26 · Thi lần 1',
            examDate: '2099-11-20',
            hasFollowUp: false,
            maxFollowUpQuestions: 2,
            examInputMode: 'VoiceOnly',
            transcriptBufferSeconds: 60,
            status: 'scheduled',
          },
        ]}
        activeShiftCountBySessionId={{
          'session-fallback-ready': 2,
          'session-fallback-zero': 0,
        }}
        preparations={[]}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />,
    )

    expect(await screen.findByText('SWD392')).toBeInTheDocument()
    const checkboxes = screen.getAllByRole('checkbox')
    expect(checkboxes).toHaveLength(2)
    expect(checkboxes[0]).not.toBeDisabled()
    expect(checkboxes[0]).toBeChecked()
    expect(checkboxes[1]).not.toBeDisabled()
    expect(checkboxes[1]).toBeChecked()
    expect(screen.getByText(/2 ca · Sẵn sàng gửi/i)).toBeInTheDocument()
    expect(screen.getByText(/Đã mở đợt · Đặt đề sớm/i)).toBeInTheDocument()

    // Also verifies noValidate lets custom Vietnamese validation surface instead of native browser blocking
    fireEvent.change(screen.getByLabelText(/Số bộ đề \/ môn/i), {
      target: { value: '0' },
    })
    fireEvent.change(screen.getByLabelText(/Hạn bàn giao bộ đề/i), {
      target: { value: '2099-11-15T17:00' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Gửi yêu cầu cho 2 môn/i }))

    expect(
      await screen.findByText(/Số bộ đề cần chuẩn bị phải là số nguyên dương\./i),
    ).toBeInTheDocument()
    expect(examPreparationService.request).not.toHaveBeenCalled()
  })

  it('filters inactive or closed semesters from setup and defaults to the available active semester', async () => {
    const oldSem = {
      id: 'sem-old',
      code: 'SP25',
      name: 'Spring 2025',
      startDate: '2025-01-01',
      endDate: '2025-04-30',
      isActive: false,
    }
    const currentSem = {
      id: 'sem-current',
      code: 'CURRENT',
      name: 'Current Active Semester',
      startDate: '2020-01-01',
      endDate: '2099-12-31',
      isActive: true,
    }
    const futureSem = {
      id: 'sem-future',
      code: 'FA99',
      name: 'Fall 2099',
      startDate: '2099-09-01',
      endDate: '2099-12-31',
      isActive: false,
    }

    render(
      <RequestSemesterPreparationDialog
        open
        semesters={[oldSem, currentSem, futureSem]}
        sessions={[]}
        preparations={[]}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />,
    )

    const semesterMenu = screen.getByRole('button', { name: 'Học kỳ' })
    expect(semesterMenu).toHaveTextContent('Current Active Semester (CURRENT)')
    fireEvent.click(semesterMenu)
    const optionLabels = screen.getAllByRole('option').map((option) => option.textContent?.trim())
    expect(optionLabels).toEqual(['Current Active Semester (CURRENT)'])
    await waitFor(() =>
      expect(officialExamService.getEligibleCourses).toHaveBeenCalledWith('sem-current'),
    )
  })

  it('shows a clear empty state when there are no active semesters available for setup', () => {
    render(
      <RequestSemesterPreparationDialog
        open
        semesters={[
          {
            id: 'sem-closed',
            code: 'SP25',
            name: 'Spring 2025',
            startDate: '2025-01-01',
            endDate: '2025-04-30',
            isActive: false,
          },
        ]}
        sessions={[]}
        preparations={[]}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />,
    )

    expect(screen.getByText('Chưa thể gửi yêu cầu chuẩn bị đề')).toBeInTheDocument()
    expect(screen.queryByLabelText(/Học kỳ \*/)).not.toBeInTheDocument()
    expect(officialExamService.getEligibleCourses).not.toHaveBeenCalled()
  })

  it('handles skipExisting concurrency fallback via getSessions and refreshes parent when session created before partial request failure', async () => {
    const onCompleted = vi.fn()
    const onClose = vi.fn()

    vi.mocked(officialExamService.batchCreateSessions).mockResolvedValue({
      semesterId: 'sem-1',
      createdCount: 0,
      sessions: [],
    })
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-concurrent-1',
        courseId: 'course-1',
        semesterId: 'sem-1',
        examAttemptType: 'FE',
        examStructureId: '',
        title: 'SWD392 · FA26 · Thi lần 1',
        examDate: '2099-11-20',
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        examInputMode: 'VoiceWithTranscriptEdit',
        transcriptBufferSeconds: 60,
        status: 'scheduled',
      },
    ])

    render(
      <RequestSemesterPreparationDialog
        open
        semesters={[semester]}
        defaultSemesterId="sem-1"
        sessions={[]}
        preparations={[]}
        onClose={onClose}
        onCompleted={onCompleted}
      />,
    )

    expect(await screen.findByText('SWD392')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/Hạn bàn giao bộ đề/i), {
      target: { value: '2099-11-15T17:00' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Gửi yêu cầu cho 1 môn/i }))

    await waitFor(() =>
      expect(officialExamService.getSessions).toHaveBeenCalledWith({ semesterId: 'sem-1' }),
    )
    await waitFor(() =>
      expect(examPreparationService.request).toHaveBeenCalledWith(
        'session-concurrent-1',
        expect.objectContaining({ requiredSetCount: 20 }),
      ),
    )
    expect(onCompleted).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('calls onCompleted to sync newly created sessions even if subsequent examPreparationService.request fails, and clamps examDate to semester bounds', async () => {
    expect(
      resolveDefaultExamDate(new Date(2026, 10, 10, 17, 0), {
        startDate: '2027-01-05',
        endDate: '2027-04-30',
      }),
    ).toBe('2027-01-05')
    expect(
      resolveDefaultExamDate(new Date(2026, 11, 30, 17, 0), {
        startDate: '2026-09-01',
        endDate: '2026-12-31',
      }),
    ).toBe('2026-12-30')

    const onCompleted = vi.fn()
    const onClose = vi.fn()
    vi.mocked(examPreparationService.request).mockRejectedValueOnce(new Error('Network down'))

    render(
      <RequestSemesterPreparationDialog
        open
        semesters={[semester]}
        defaultSemesterId="sem-1"
        sessions={[]}
        preparations={[]}
        onClose={onClose}
        onCompleted={onCompleted}
      />,
    )

    expect(await screen.findByText('SWD392')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/Hạn bàn giao bộ đề/i), {
      target: { value: '2099-11-15T17:00' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Gửi yêu cầu cho 1 môn/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/SWD392:/i)
    expect(onCompleted).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('computes and submits distinct requiredSetCount per distribution mode for mixed ENT (SHARED_PER_SHIFT) and SE (UNIQUE_PER_STUDENT) courses', async () => {
    const onCompleted = vi.fn()
    const onClose = vi.fn()

    vi.mocked(officialExamService.getEligibleCourses).mockResolvedValue([
      {
        courseId: 'course-ent',
        courseCode: 'ENT303',
        courseName: 'English Preparation 3',
        semesterId: 'sem-1',
        semesterCode: 'FA26',
        activeClassCount: 2,
        eligibleStudentCount: 48,
        maxStudentsPerRoom: 24,
        recommendedRoomCount: 2,
        examDistributionMode: 'SHARED_PER_SHIFT',
        activeExamStructureId: null,
        activeExamStructureName: null,
        handedOverExamSetCount: 0,
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        existingSessionId: 'session-ent-1',
        existingSessionTitle: 'ENT303 · FA26 · Thi lần 1',
        existingSessionStatus: 'scheduled',
        feSession: {
          sessionId: 'session-ent-1',
          title: 'ENT303 · FA26 · Thi lần 1',
          status: 'scheduled',
          candidateCount: 48,
          allocatedCount: 0,
        },
        reSession: null,
      },
      {
        courseId: 'course-se',
        courseCode: 'SWD392',
        courseName: 'Software Architecture',
        semesterId: 'sem-1',
        semesterCode: 'FA26',
        activeClassCount: 2,
        eligibleStudentCount: 40,
        maxStudentsPerRoom: 24,
        recommendedRoomCount: 2,
        examDistributionMode: 'UNIQUE_PER_STUDENT',
        activeExamStructureId: null,
        activeExamStructureName: null,
        handedOverExamSetCount: 0,
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        existingSessionId: 'session-se-1',
        existingSessionTitle: 'SWD392 · FA26 · Thi lần 1',
        existingSessionStatus: 'scheduled',
        feSession: {
          sessionId: 'session-se-1',
          title: 'SWD392 · FA26 · Thi lần 1',
          status: 'scheduled',
          candidateCount: 40,
          allocatedCount: 0,
        },
        reSession: null,
      },
    ])

    const { container } = render(
      <RequestSemesterPreparationDialog
        open
        semesters={[semester]}
        defaultSemesterId="sem-1"
        sessions={[
          {
            id: 'session-ent-1',
            courseId: 'course-ent',
            semesterId: 'sem-1',
            examAttemptType: 'FE',
            examStructureId: '',
            title: 'ENT303 · FA26 · Thi lần 1',
            examDate: '2099-11-20',
            hasFollowUp: false,
            maxFollowUpQuestions: 2,
            examInputMode: 'VoiceOnly',
            transcriptBufferSeconds: 60,
            status: 'scheduled',
            examDistributionMode: 'SHARED_PER_SHIFT',
            activeShiftCount: 2,
          },
          {
            id: 'session-se-1',
            courseId: 'course-se',
            semesterId: 'sem-1',
            examAttemptType: 'FE',
            examStructureId: '',
            title: 'SWD392 · FA26 · Thi lần 1',
            examDate: '2099-11-20',
            hasFollowUp: false,
            maxFollowUpQuestions: 2,
            examInputMode: 'VoiceOnly',
            transcriptBufferSeconds: 60,
            status: 'scheduled',
            examDistributionMode: 'UNIQUE_PER_STUDENT',
            activeShiftCount: 2,
          },
        ]}
        preparations={[]}
        onClose={onClose}
        onCompleted={onCompleted}
      />,
    )

    expect(await screen.findByText('ENT303')).toBeInTheDocument()
    expect(screen.getByText('SWD392')).toBeInTheDocument()
    // HTML5 validity: per-row set-count input label must never be nested inside outer checkbox label
    expect(container.querySelectorAll('label label')).toHaveLength(0)
    expect(screen.getByLabelText('Số bộ đề cho ENT303')).toHaveValue(1)
    expect(screen.getByLabelText('Số bộ đề cho SWD392')).toHaveValue(20)

    fireEvent.change(screen.getByLabelText(/Hạn bàn giao bộ đề/i), {
      target: { value: '2099-11-15T17:00' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Gửi yêu cầu cho 2 môn/i }))

    await waitFor(() => expect(examPreparationService.request).toHaveBeenCalledTimes(2))
    expect(examPreparationService.request).toHaveBeenCalledWith(
      'session-ent-1',
      expect.objectContaining({ requiredSetCount: 1 }),
    )
    expect(examPreparationService.request).toHaveBeenCalledWith(
      'session-se-1',
      expect.objectContaining({ requiredSetCount: 20 }),
    )
    expect(onCompleted).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
