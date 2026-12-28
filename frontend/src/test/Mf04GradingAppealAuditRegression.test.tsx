import type { ComponentProps } from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OfficialExamScorecardView, StudentOfficialExamsPage } from '@/pages/student/ExamHistoryPage'
import {
  isPendingEvaluation,
  isShiftEndedForAudit,
  reviewGroup,
  SUBMISSION_GRACE_PERIOD_MS,
} from '@/pages/lecturer/auditStatus'
import { ExaminationOfficerGradePublicationPage } from '@/pages/examination-officer/ExaminationOfficerGradePublicationPage'
import { AppealRegradeEvidenceDrawer } from '@/components/appeals/AppealRegradeEvidenceDrawer'
import { studentOverviewService } from '@/services/studentOverview.service'
import type { Appeal } from '@/types/appeal.types'
import type { AuditEvidenceItem, ExamShift } from '@/types/officialExam.types'

const mocks = vi.hoisted(() => ({
  dashboardGet: vi.fn(),
  appealsList: vi.fn(),
  appealsGetEvidence: vi.fn(),
  getStudentGrade: vi.fn(),
  acknowledgeGrade: vi.fn(),
  getAuditEvidence: vi.fn(),
  getShifts: vi.fn(),
  getShiftOverview: vi.fn(),
  publishGrades: vi.fn(),
  markAbsentTickets: vi.fn(),
}))

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'stu-1', fullName: 'SV Test', email: 'sv@fpt.edu.vn', role: 'Student' },
  }),
}))

vi.mock('@/services/api.client', () => ({
  default: { get: mocks.dashboardGet },
}))

vi.mock('@/services/appeals.service', () => ({
  appealsService: {
    list: mocks.appealsList,
    create: vi.fn(),
    getEvidence: mocks.appealsGetEvidence,
  },
}))

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getStudentGrade: mocks.getStudentGrade,
    acknowledgeGrade: mocks.acknowledgeGrade,
    getAuditEvidence: mocks.getAuditEvidence,
    getShifts: mocks.getShifts,
    getShiftOverview: mocks.getShiftOverview,
    publishGrades: mocks.publishGrades,
    markAbsentTickets: mocks.markAbsentTickets,
  },
}))

vi.mock('@/services/proctor.service', () => ({
  proctorService: {
    suspendTicket: vi.fn(),
  },
}))

type ScorecardProps = ComponentProps<typeof OfficialExamScorecardView>

const baseScorecardProps: ScorecardProps = {
  ticket: {
    ticketId: 'ticket-1',
    shiftId: 'shift-1',
    courseCode: 'SWD392',
    courseName: 'Software Architecture',
    sessionTitle: 'SWD392 FE',
    shiftName: 'Ca 1',
    roomLab: 'LAB-301',
    examDate: '2026-11-14',
    startTime: '2026-11-14T01:00:00Z',
    endTime: '2026-11-14T02:00:00Z',
    seatNumber: 1,
    status: 'PUBLISHED',
    finalScore: 7.5,
    isLocked: true,
    isGradesPublished: true,
    gradesPublishedAt: '2026-11-14T03:00:00Z',
    studentAcknowledgementStatus: 'PENDING',
  },
  grade: {
    ticketId: 'ticket-1',
    studentCode: 'SE189001',
    fullName: 'SV Test',
    courseCode: 'SWD392',
    status: 'PUBLISHED',
    isLocked: true,
    totalScore: 7.5,
    publishedAt: '2026-11-14T03:00:00Z',
    publishedBy: 'eo@fpt.edu.vn',
    studentAcknowledgementStatus: 'PENDING',
    detailedScorecard: [
      {
        questionId: 'q-1',
        submissionId: 'sub-1',
        questionTitle: 'Clean Architecture',
        questionContent: 'Trình bày Clean Architecture.',
        questionImageUrl: null,
        questionImageDescription: null,
        score: 7.0,
        criteriaScores: [],
        strengths: null,
        weaknesses: null,
        improvementSuggestions: null,
        studentTranscript: 'Trình bày Clean Architecture.',
        lecturerOverrideReason: null,
        maxPoints: 5,
        weightedScore: 3.5,
      },
      {
        questionId: 'q-2',
        submissionId: 'sub-2',
        questionTitle: 'CQRS & MediatR',
        questionContent: 'Giải thích CQRS.',
        questionImageUrl: null,
        questionImageDescription: null,
        score: 8.0,
        criteriaScores: [],
        strengths: null,
        weaknesses: null,
        improvementSuggestions: null,
        studentTranscript: 'Giải thích CQRS và MediatR.',
        lecturerOverrideReason: null,
        maxPoints: 5,
        weightedScore: 4.0,
      },
    ],
    internalAppeal: {
      canAppeal: true,
      canAcknowledge: false,
      instruction: 'Bạn có thể gửi phúc khảo trước thời điểm hết hạn.',
      appealDeadlineDays: 3,
      appealDeadlineAtUtc: '2026-11-17T03:00:00Z',
      appealEndpoint: '/api/v1/appeals',
    },
  },
  appealReason: 'Xin xem lại tiêu chí chấm câu 2',
  appealReasonError: '',
  onChangeAppealReason: vi.fn(),
  onCreateAppeal: vi.fn(),
  busy: false,
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

beforeEach(() => {
  mocks.dashboardGet.mockResolvedValue({ data: { officialExamTickets: [] } })
  mocks.appealsList.mockResolvedValue([])
  mocks.getStudentGrade.mockResolvedValue(baseScorecardProps.grade)
  mocks.getShiftOverview.mockResolvedValue(null)
})

describe('MF-04 Grading & Appeal Audit Regressions', () => {
  it('renders [SUSPENDED] badge and suspension reason cleanly on Student Portal list and detail', async () => {
    mocks.dashboardGet.mockResolvedValue({
      data: {
        officialExamTickets: [
          {
            ticketId: 'ticket-susp',
            shiftId: 'shift-1',
            courseCode: 'SWD392',
            courseName: 'Software Architecture',
            sessionTitle: 'SWD392 FE',
            shiftName: 'Ca 1',
            roomLab: 'LAB-301',
            examDate: '2026-11-14',
            startTime: '2026-11-14T01:00:00Z',
            endTime: '2026-11-14T02:00:00Z',
            seatNumber: 4,
            status: 'PUBLISHED',
            isSuspended: true,
            suspensionReason: 'Rời cửa sổ thi nhiều lần trong giờ làm bài.',
            finalScore: 0,
            isLocked: true,
            isGradesPublished: true,
            gradesPublishedAt: '2026-11-14T03:00:00Z',
            studentAcknowledgementStatus: 'PENDING',
          },
        ],
      },
    })

    render(
      <MemoryRouter>
        <StudentOfficialExamsPage />
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('tab', { name: /Tất cả/ }))
    expect(await screen.findByText('Đình chỉ thi')).toBeInTheDocument()

    render(
      <OfficialExamScorecardView
        {...baseScorecardProps}
        ticket={{
          ...baseScorecardProps.ticket,
          isSuspended: true,
          suspensionReason: 'Rời cửa sổ thi nhiều lần trong giờ làm bài.',
          finalScore: 0,
        }}
        grade={{
          ...baseScorecardProps.grade,
          isSuspended: true,
          suspensionReason: 'Rời cửa sổ thi nhiều lần trong giờ làm bài.',
          totalScore: 0,
          detailedScorecard: [],
          internalAppeal: {
            ...baseScorecardProps.grade.internalAppeal,
            canAppeal: false,
            instruction: 'Bài thi đã bị đình chỉ do vi phạm quy chế nên không đủ điều kiện gửi đơn phúc khảo.',
          },
        }}
      />,
    )

    expect(screen.getByText('Đình chỉ thi · 0.00đ')).toBeInTheDocument()
    expect(screen.getByText('Rời cửa sổ thi nhiều lần trong giờ làm bài.')).toBeInTheDocument()
  })

  it('re-enables "Phúc khảo câu khác" after a per-question appeal is resolved, excludes whole-ticket, and disables resolved questions', async () => {
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-15T10:00:00Z'))

    try {
      const resolvedQ1Appeal: Appeal = {
        id: 'appeal-q1',
        ticketId: 'ticket-1',
        studentId: 'stu-1',
        studentCode: 'SE189001',
        studentName: 'SV Test',
        sessionId: 'session-1',
        sessionTitle: 'SWD392 FE',
        submissionId: 'sub-1',
        reason: 'Xin phúc khảo câu 1',
        status: 'APPROVED',
        assignedTo: 'lec-2',
        assignedToName: 'GV 2',
        reviewedBy: 'lec-2',
        reviewedByName: 'GV 2',
        decision: 'APPROVED',
        originalScore: 7.0,
        proposedScore: 8.0,
        reviewNotes: 'Đã nâng điểm câu 1.',
        createdAt: '2026-11-14T05:00:00Z',
        updatedAt: '2026-11-14T08:00:00Z',
        resolvedAt: '2026-11-14T08:00:00Z',
      }

      const onChangeAppealScope = vi.fn()
      render(
        <OfficialExamScorecardView
          {...baseScorecardProps}
          appeals={[resolvedQ1Appeal]}
          appealScope="whole"
          onChangeAppealScope={onChangeAppealScope}
        />,
      )

      const anotherBtn = screen.getByRole('button', { name: 'Phúc khảo câu khác' })
      fireEvent.click(anotherBtn)
      expect(onChangeAppealScope).toHaveBeenCalledWith('sub:sub-2')

      const dialog = screen.getByRole('dialog', { name: 'Gửi đơn phúc khảo' })
      const scopeTrigger = within(dialog).getByRole('button', { name: 'Phạm vi phúc khảo' })
      fireEvent.click(scopeTrigger)

      const listbox = await screen.findByRole('listbox', { name: 'Phạm vi phúc khảo' })
      expect(within(listbox).queryByText('Toàn bộ bài thi')).not.toBeInTheDocument()
      const q1Option = within(listbox).getByRole('option', { name: /Câu 1: Clean Architecture/i })
      const q2Option = within(listbox).getByRole('option', { name: /Câu 2: CQRS & MediatR/i })
      expect(q1Option).toBeDisabled()
      expect(q2Option).toBeEnabled()
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('enforces 2-minute SubmissionGracePeriod in auditStatus and does not mislabel manually audited AI-failed tickets as pending', () => {
    vi.useFakeTimers()
    const endTimeIso = '2026-11-20T09:30:00.000Z'
    const shift = {
      id: 'shift-grace',
      sessionId: 'session-1',
      shiftName: 'Ca 1',
      roomLab: 'LAB-301',
      startTime: '2026-11-20T08:30:00.000Z',
      endTime: endTimeIso,
      status: 'in_progress',
    } as ExamShift

    // 1 phút sau EndTime (vẫn trong 2 phút ân hạn)
    vi.setSystemTime(Date.parse(endTimeIso) + 60_000)
    expect(isShiftEndedForAudit(shift)).toBe(false)

    // Đúng 2 phút sau EndTime (hết ân hạn)
    vi.setSystemTime(Date.parse(endTimeIso) + SUBMISSION_GRACE_PERIOD_MS)
    expect(isShiftEndedForAudit(shift)).toBe(true)

    const manuallyGradedFailedAi = {
      ticketId: 'ticket-ai-failed',
      submissionId: 'sub-failed-1',
      status: 'AUDITED',
      isLocked: false,
      isManuallyReviewed: false,
      aiScore: null,
      finalScore: 7.5,
      confidenceScore: null,
      isSuspicious: false,
      overrideReason: 'Giám khảo chấm tay do bài gặp lỗi AI.',
      mainSubmissions: [
        {
          submissionId: 'sub-failed-1',
          examQuestionId: 'q-1',
          orderIndex: 1,
          aiScore: null,
          finalScore: 7.5,
          confidenceScore: null,
          isSuspicious: false,
        },
      ],
    } as unknown as AuditEvidenceItem

    expect(isPendingEvaluation(manuallyGradedFailedAi)).toBe(false)
    expect(reviewGroup(manuallyGradedFailedAi, true, false)).toBe('ai-graded')
  })

  it('blocks grade publication on EO page during the 2-minute grace window after shift EndTime', async () => {
    const endTimeIso = '2026-11-20T09:30:00.000Z'
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(endTimeIso) + 30_000)

    try {
      mocks.getShifts.mockResolvedValue([
        {
          id: 'shift-grace-eo',
          gradingFinalizedAt: '2026-11-20T09:30:10Z',
          sessionId: 'session-1',
          shiftName: 'Ca 1',
          roomLab: 'LAB-301',
          startTime: '2026-11-20T08:30:00.000Z',
          endTime: endTimeIso,
          status: 'in_progress',
          isGradesPublished: false,
          gradesPublishedAt: null,
        },
      ])
      mocks.getAuditEvidence.mockResolvedValue([
        {
          ticketId: 'ticket-1',
          studentCode: 'SE189001',
          fullName: 'SV Test',
          seatNumber: 1,
          status: 'LOCKED',
          audioR2Url: null,
          audioHashSha256: null,
          transcriptWhisper: 'Answer',
          aiScore: 8,
          confidenceScore: 0.9,
          isSuspicious: false,
          suspiciousReason: null,
          cotTrace: 'Good',
          finalScore: 8,
          isLocked: true,
        },
      ])

      render(
        <MemoryRouter initialEntries={['/examination-officer/grades/shift-grace-eo']}>
          <Routes>
            <Route
              path="/examination-officer/grades/:shiftId"
              element={<ExaminationOfficerGradePublicationPage />}
            />
          </Routes>
        </MemoryRouter>,
      )

      expect(
        await screen.findByText(/Ca thi đang trong thời gian ân hạn nộp bài \(2 phút sau giờ kết thúc\)\./),
      ).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Công bố điểm' })).toBeDisabled()
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('renders missing-answer appeal scope and missing question tab in AppealRegradeEvidenceDrawer', async () => {
    mocks.appealsGetEvidence.mockResolvedValue({
      ticketId: 'ticket-miss',
      studentCode: 'SE189010',
      fullName: 'Trần Bỏ Trống',
      seatNumber: 5,
      status: 'PUBLISHED',
      audioR2Url: null,
      audioHashSha256: null,
      transcriptWhisper: null,
      aiScore: 4.0,
      confidenceScore: 0.85,
      isSuspicious: false,
      suspiciousReason: null,
      cotTrace: null,
      finalScore: 4.0,
      isLocked: true,
      mainSubmissions: [
        {
          submissionId: 'sub-q1',
          examQuestionId: 'eq-1',
          orderIndex: 1,
          questionTitle: 'Câu 1',
          questionContent: 'Nội dung câu 1',
          questionImageUrl: null,
          questionImageDescription: null,
          audioR2Url: null,
          audioHashSha256: null,
          transcriptWhisper: 'Trả lời câu 1.',
          timestampsWhisper: null,
          aiScore: 8.0,
          confidenceScore: 0.85,
          isSuspicious: false,
          suspiciousReason: null,
          finalScore: 8.0,
          cotTrace: 'Ổn.',
          sectionId: 'sec-1',
          sectionOrderIndex: 1,
          sectionTitle: 'Phần 1',
          questionTypeName: 'Vấn đáp chuẩn',
          maxPoints: 5,
          weightedAiScore: 4.0,
          weightedFinalScore: 4.0,
        },
      ],
      missingQuestions: [
        {
          answerStatus: 'MISSING',
          submissionId: '',
          examQuestionId: 'eq-2-missing',
          orderIndex: 2,
          questionTitle: 'Câu 2 bỏ trống',
          questionContent: 'Nội dung câu 2',
          questionImageUrl: null,
          questionImageDescription: null,
          audioR2Url: null,
          audioHashSha256: null,
          transcriptWhisper: null,
          timestampsWhisper: null,
          aiScore: null,
          confidenceScore: null,
          isSuspicious: false,
          suspiciousReason: null,
          finalScore: null,
          cotTrace: null,
          sectionId: 'sec-1',
          sectionOrderIndex: 1,
          sectionTitle: 'Phần 1',
          questionTypeName: 'Vấn đáp chuẩn',
          maxPoints: 5,
          weightedAiScore: null,
          weightedFinalScore: null,
        },
      ],
    })

    render(
      <AppealRegradeEvidenceDrawer
        appealId="appeal-missing-q2"
        studentCode="SE189010"
        studentName="Trần Bỏ Trống"
        targetSubmissionId={null}
        targetQuestionId="eq-2-missing"
        targetItemId={null}
        open
        onClose={vi.fn()}
      />,
    )

    expect(await screen.findByText('Phúc khảo riêng Câu 2 — thang 10')).toBeInTheDocument()
    const tabQ2 = screen.getByRole('tab', { name: /Câu 2/i })
    expect(tabQ2).toHaveAttribute('aria-selected', 'true')
    expect(
      screen.getByText('Thí sinh bỏ trống câu/ý này (chưa có câu trả lời hoặc bản ghi âm).'),
    ).toBeInTheDocument()
  })

  it('normalizeGrade preserves isAbsent, isSuspended, hasNoAnswers, and suspensionReason for both camelCase and PascalCase payloads', async () => {
    const actualService = await vi.importActual<typeof import('@/services/officialExam.service')>(
      '@/services/officialExam.service',
    )

    const camelNormalized = actualService.normalizeGrade({
      ticketId: 'ticket-susp-camel',
      studentCode: 'SE189020',
      fullName: 'SV Camel',
      courseCode: 'SWD392',
      status: 'PUBLISHED',
      isLocked: true,
      isAbsent: false,
      isSuspended: true,
      hasNoAnswers: false,
      suspensionReason: 'Rời cửa sổ thi nhiều lần.',
      totalScore: 0,
      publishedAt: '2026-11-20T10:00:00Z',
      publishedBy: 'eo@fpt.edu.vn',
      studentAcknowledgementStatus: 'PENDING',
      detailedScorecard: [],
      internalAppeal: {
        canAppeal: false,
        canAcknowledge: false,
        instruction: 'Đã bị đình chỉ.',
        appealDeadlineDays: 3,
        appealDeadlineAtUtc: '2026-11-23T10:00:00Z',
        appealEndpoint: '/api/v1/appeals',
      },
    })

    expect(camelNormalized.isAbsent).toBe(false)
    expect(camelNormalized.isSuspended).toBe(true)
    expect(camelNormalized.hasNoAnswers).toBe(false)
    expect(camelNormalized.suspensionReason).toBe('Rời cửa sổ thi nhiều lần.')

    const pascalNormalized = actualService.normalizeGrade({
      TicketId: 'ticket-abs-pascal',
      StudentCode: 'SE189021',
      FullName: 'SV Pascal',
      CourseCode: 'SWD392',
      Status: 'PUBLISHED',
      IsLocked: true,
      IsAbsent: true,
      IsSuspended: false,
      HasNoAnswers: true,
      SuspensionReason: null,
      TotalScore: 0,
      PublishedAt: '2026-11-20T10:00:00Z',
      PublishedBy: 'eo@fpt.edu.vn',
      StudentAcknowledgementStatus: 'PENDING',
      DetailedScorecard: [],
      InternalAppeal: {
        CanAppeal: true,
        CanAcknowledge: true,
        WholeTicketOnly: true,
        Instruction: 'Có thể gửi đơn.',
        AppealDeadlineDays: 3,
        AppealDeadlineAtUtc: '2026-11-23T10:00:00Z',
        AppealEndpoint: '/api/v1/appeals',
      },
    })

    expect(pascalNormalized.isAbsent).toBe(true)
    expect(pascalNormalized.isSuspended).toBe(false)
    expect(pascalNormalized.hasNoAnswers).toBe(true)
    expect(pascalNormalized.suspensionReason).toBeNull()
  })

  it('studentOverviewService.getOfficialExamTickets maps isSuspended, suspensionReason, isAbsent, and hasNoAnswers', async () => {
    mocks.dashboardGet.mockResolvedValueOnce({
      data: {
        officialExamTickets: [
          {
            ticketId: 'ticket-ov-1',
            courseCode: 'SWD392',
            courseName: 'Software Architecture',
            shiftName: 'Ca 1',
            roomLab: 'LAB-301',
            startTime: '2026-11-20T08:00:00Z',
            endTime: '2026-11-20T09:00:00Z',
            seatNumber: 3,
            status: 'PUBLISHED',
            isGradesPublished: true,
            isAbsent: false,
            isSuspended: true,
            suspensionReason: 'Sử dụng thiết bị trái phép.',
            hasNoAnswers: false,
          },
          {
            TicketId: 'ticket-ov-2',
            CourseCode: 'PRN231',
            CourseName: 'Web API',
            ShiftName: 'Ca 2',
            RoomLab: 'LAB-302',
            StartTime: '2026-11-20T10:00:00Z',
            SeatNumber: 4,
            Status: 'PUBLISHED',
            IsGradesPublished: true,
            IsAbsent: true,
            IsSuspended: false,
            SuspensionReason: null,
            HasNoAnswers: true,
          },
        ],
      },
    })

    const tickets = await studentOverviewService.getOfficialExamTickets()
    expect(tickets).toHaveLength(2)
    expect(tickets[0]).toMatchObject({
      ticketId: 'ticket-ov-1',
      isAbsent: false,
      isSuspended: true,
      suspensionReason: 'Sử dụng thiết bị trái phép.',
      hasNoAnswers: false,
    })
    expect(tickets[1]).toMatchObject({
      ticketId: 'ticket-ov-2',
      isAbsent: true,
      isSuspended: false,
      suspensionReason: null,
      hasNoAnswers: true,
    })
  })
})
