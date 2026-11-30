import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RequestSemesterPreparationDialog } from '../RequestSemesterPreparationDialog'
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

  it('clears loading state on eligible-courses happy path, validates examDate, and requests preparation', async () => {
    const onCompleted = vi.fn()
    const onClose = vi.fn()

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
    const submitBtn = screen.getByRole('button', { name: /Gửi yêu cầu cho 1 môn/i })
    await waitFor(() => expect(submitBtn).toBeEnabled())

    // Empty examDate is rejected before calling API
    fireEvent.change(screen.getByLabelText(/Ngày thi dự kiến/i), { target: { value: '' } })
    fireEvent.click(submitBtn)
    expect(await screen.findByRole('alert')).toHaveTextContent(/ngày thi dự kiến hợp lệ/i)
    expect(officialExamService.batchCreateSessions).not.toHaveBeenCalled()

    // Valid date + future deadline submits cleanly
    fireEvent.change(screen.getByLabelText(/Ngày thi dự kiến/i), { target: { value: '2099-11-20' } })
    fireEvent.change(screen.getByLabelText(/Hạn bàn giao bộ đề/i), {
      target: { value: '2099-11-15T17:00' },
    })
    fireEvent.click(submitBtn)

    await waitFor(() =>
      expect(examPreparationService.request).toHaveBeenCalledWith(
        'session-created-1',
        expect.objectContaining({ requiredSetCount: 2 }),
      ),
    )
    expect(onCompleted).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it('resolves existing server sessions via getSessions when batchCreateSessions skips existing', async () => {
    vi.mocked(officialExamService.batchCreateSessions).mockResolvedValue({
      semesterId: 'sem-1',
      createdCount: 0,
      sessions: [],
    })
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-existing-server',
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
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />,
    )

    expect(await screen.findByText('SWD392')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/Hạn bàn giao bộ đề/i), {
      target: { value: '2099-11-15T17:00' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Gửi yêu cầu cho 1 môn/i }))

    await waitFor(() =>
      expect(examPreparationService.request).toHaveBeenCalledWith(
        'session-existing-server',
        expect.objectContaining({ requiredSetCount: 2 }),
      ),
    )
  })
})
