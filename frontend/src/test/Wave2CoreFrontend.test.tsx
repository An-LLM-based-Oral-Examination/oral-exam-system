import { ToastHost } from '@/components/common/toast'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HubConnectionState } from '@microsoft/signalr'
import { ExamPaperAuthoringDialog } from '@/components/official-exams/ExamPaperAuthoringDialog'
import { CreatePracticeQuestionForm } from '@/pages/lecturer/CreateQuestionPage'
import { PracticeSessionScorecard } from '@/components/practice/PracticeSessionScorecard'
import { StudentDashboardPage } from '@/pages/student/StudentDashboardPage'
import { InClassShiftResultsPage } from '@/pages/lecturer/InClassShiftResultsPage'
import { AdminUsersPage } from '@/pages/admin/AdminUsersPage'
import { AdminCoursesPage } from '@/pages/admin/AdminCoursesPage'
import { useSignalR } from '@/hooks/useSignalR'
import apiClient from '@/services/api.client'
import { adminService } from '@/services/admin.service'
import { classService } from '@/services/class.service'
import { courseService } from '@/services/course.service'
import { courseCloService } from '@/services/courseClo.service'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { examPreparationService } from '@/services/examPreparation.service'
import { inClassShiftService } from '@/services/inClassShift.service'
import { mockExamService } from '@/services/mockExam.service'
import { questionService } from '@/services/question.service'
import { studentOverviewService } from '@/services/studentOverview.service'
import type { CourseClo } from '@/types/courseClo.types'
import type { ExamBlueprint, ExamPaper, PaperQuestion } from '@/types/examPreparation.types'
import type { PracticeSessionDetail } from '@/types/practice.types'

const currentAuthState = vi.hoisted(() => ({
  user: {
    id: '00000000-0000-4000-8000-000000000099',
    fullName: 'Quản trị viên A',
    email: 'admin@fpt.edu.vn',
    role: 'Admin' as 'Admin' | 'Instructor' | 'Student',
  },
}))

const mockPracticeHub = vi.hoisted(() => {
  const handlers: Record<string, ((...args: unknown[]) => void)[]> = {}
  let oncloseCb: ((err?: Error) => void) | undefined
  let onreconnectedCb: (() => void) | undefined
  return {
    connection: {
      state: 'Disconnected' as HubConnectionState,
      on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
        handlers[event] = handlers[event] ?? []
        handlers[event].push(cb)
      }),
      off: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
        handlers[event] = (handlers[event] ?? []).filter((fn) => fn !== cb)
      }),
      onreconnecting: vi.fn(),
      onreconnected: vi.fn((cb: () => void) => {
        onreconnectedCb = cb
      }),
      onclose: vi.fn((cb: (err?: Error) => void) => {
        oncloseCb = cb
      }),
      start: vi.fn(async () => {
        await new Promise((resolve) => window.setTimeout(resolve, 10))
        mockPracticeHub.connection.state = HubConnectionState.Connected
      }),
      stop: vi.fn(async () => {
        mockPracticeHub.connection.state = HubConnectionState.Disconnected
      }),
      invoke: vi.fn(async () => undefined),
    },
    triggerClose: () => oncloseCb?.(),
    triggerReconnected: () => onreconnectedCb?.(),
    reset: () => {
      for (const key of Object.keys(handlers)) delete handlers[key]
      oncloseCb = undefined
      onreconnectedCb = undefined
      mockPracticeHub.connection.state = HubConnectionState.Disconnected
    },
  }
})

const mockShiftHub = vi.hoisted(() => {
  const handlers: Record<string, ((...args: unknown[]) => void)[]> = {}
  return {
    connection: {
      state: 'Disconnected' as HubConnectionState,
      on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
        handlers[event] = handlers[event] ?? []
        handlers[event].push(cb)
      }),
      off: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
        handlers[event] = (handlers[event] ?? []).filter((fn) => fn !== cb)
      }),
      onreconnected: vi.fn(),
      onclose: vi.fn(),
      start: vi.fn(async () => {
        mockShiftHub.connection.state = HubConnectionState.Connected
      }),
      stop: vi.fn(async () => {
        mockShiftHub.connection.state = HubConnectionState.Disconnected
      }),
      invoke: vi.fn(async () => undefined),
    },
    emit: (event: string) => {
      for (const cb of handlers[event] ?? []) cb()
    },
    reset: () => {
      for (const key of Object.keys(handlers)) delete handlers[key]
      mockShiftHub.connection.state = HubConnectionState.Disconnected
    },
  }
})

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: currentAuthState.user,
    token: 'test-token',
    isAuthenticated: true,
    isAdmin: currentAuthState.user.role === 'Admin',
    isInstructor: currentAuthState.user.role === 'Instructor',
    isStudent: currentAuthState.user.role === 'Student',
    logout: vi.fn(),
  }),
}))

vi.mock('@/services/signalr.service', () => ({
  createPracticeHubConnection: vi.fn(() => mockPracticeHub.connection),
  createInClassShiftHubConnection: vi.fn(() => mockShiftHub.connection),
}))

vi.mock('@/services/api.client', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
  ensureFreshAccessToken: vi.fn().mockResolvedValue('fresh-token'),
}))

vi.mock('@/pages/student/StudentOverviewThreeScene', () => ({
  StudentOverviewThreeScene: () => <div data-testid="mock-three-scene" />,
}))

vi.mock('@/services/examPreparation.service', () => ({
  examPreparationService: {
    createPaper: vi.fn(),
    savePaper: vi.fn(),
    createQuestion: vi.fn(),
    availableQuestions: vi.fn(),
  },
}))

vi.mock('@/services/question.service', () => ({
  questionService: {
    getQuestions: vi.fn(),
    getQuestionById: vi.fn(),
    generateFromClo: vi.fn(),
    uploadQuestionImage: vi.fn(),
    uploadQuestionAudio: vi.fn(),
    transcribeStimulusAudio: vi.fn(),
    createDraft: vi.fn(),
    createPracticeQuestion: vi.fn(),
    updateDraft: vi.fn(),
    batchApprove: vi.fn(),
    batchSubmitForReview: vi.fn(),
  },
}))

vi.mock('@/services/course.service', () => ({
  courseService: {
    getLecturerCourses: vi.fn(),
  },
}))

vi.mock('@/services/courseClo.service', () => ({
  courseCloService: {
    list: vi.fn(),
    getManagedCourses: vi.fn(),
  },
}))

vi.mock('@/services/courseQuestionType.service', () => ({
  courseQuestionTypeService: {
    list: vi.fn(),
  },
}))

vi.mock('@/services/studentOverview.service', () => ({
  studentOverviewService: {
    getCourses: vi.fn(),
    getPracticeHistory: vi.fn(),
    getOfficialExamTickets: vi.fn(),
    getMockExamQuota: vi.fn(),
  },
}))

vi.mock('@/services/class.service', () => ({
  classService: {
    listMyClasses: vi.fn(),
    listSemesters: vi.fn(),
  },
}))

vi.mock('@/services/mockExam.service', () => ({
  mockExamService: {
    getHistory: vi.fn(),
  },
}))

vi.mock('@/services/inClassShift.service', () => ({
  inClassShiftService: {
    listStudentShifts: vi.fn(),
    getShift: vi.fn(),
    listSubmissions: vi.fn(),
  },
}))

vi.mock('@/services/admin.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/admin.service')>()
  return {
    ...actual,
    adminService: {
      ...actual.adminService,
      getUsers: vi.fn(),
      getDepartmentHeads: vi.fn(),
      getSemesters: vi.fn(),
      getAcademicPrograms: vi.fn(),
      getCourses: vi.fn(),
      getSemesterCourseOfferings: vi.fn(),
      updateCourse: vi.fn(),
      createCourse: vi.fn(),
    },
  }
})

const sampleAnswer =
  'Đây là đáp án mẫu đầy đủ hơn năm mươi ký tự để vượt qua kiểm tra hợp lệ của biểu mẫu soạn câu hỏi.'

describe('Wave 2B Core Frontend Fixes (MF-03, MF-01, MF-02, MF-05, Admin)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockPracticeHub.reset()
    mockShiftHub.reset()
  })

  afterEach(() => {
    cleanup()
  })

  it('[P0-11 & P1-20] ExamPaperAuthoringDialog sends cloId: null for English courses and uses PUT updateDraft when editing an already-saved manual question', async () => {
    currentAuthState.user = {
      id: '00000000-0000-4000-8000-000000000011',
      fullName: 'Giảng viên Tiếng Anh',
      email: 'gv.ent@fpt.edu.vn',
      role: 'Instructor',
    }
    const fallbackClos: CourseClo[] = [
      {
        id: 'clo-should-not-attach',
        courseId: 'course-ent',
        cloCode: 'CLO1',
        description: 'Unexpected CLO',
        bloomLevel: 'Understand',
        orderIndex: 1,
        isActive: true,
        createdAt: '2026-01-01',
      },
    ]
    const blueprint: ExamBlueprint = {
      id: 'bp-ent',
      name: 'Khung ENT104',
      totalQuestions: 1,
      durationMinutes: 15,
      easyCount: 0,
      mediumCount: 1,
      hardCount: 0,
      cloIds: [],
    }
    const existingQuestion: PaperQuestion = {
      questionId: 'saved-q-101',
      sourceQuestionId: 'saved-q-101',
      orderIndex: 1,
      title: 'Speaking Part 1',
      content: 'Describe your favorite hobby in daily life.',
      sampleAnswer,
      cloId: 'clo-should-not-attach',
      bloomLevel: 'Understand',
      difficulty: 'medium',
      source: 'manual',
      isBankQuestion: false,
      imageUrl: null,
      imageDescription: null,
      rubricName: 'Speaking Rubric',
      totalMaxScore: 10,
      criteria: [
        {
          name: 'Fluency',
          description: 'Smooth speech',
          maxScore: 5,
          weight: 0.5,
          bloomLevel: 'Understand',
          orderIndex: 1,
        },
        {
          name: 'Vocabulary',
          description: 'Range',
          maxScore: 5,
          weight: 0.5,
          bloomLevel: 'Understand',
          orderIndex: 2,
        },
      ],
    }
    const existingPaper: ExamPaper = {
      id: 'paper-ent-1',
      assignmentId: null,
      structureId: 'bp-ent',
      courseId: 'course-ent',
      sessionId: 'sess-ent-1',
      createdBy: currentAuthState.user.id,
      setCode: 'DE-ENT-01',
      status: 'DRAFT',
      reviewNotes: null,
      submittedAt: null,
      approvedAt: null,
      handedOverAt: null,
      generatedAt: '2026-11-01',
      isActive: true,
      questions: [existingQuestion],
    }

    vi.mocked(examPreparationService.availableQuestions).mockResolvedValue([])
    vi.mocked(questionService.updateDraft).mockResolvedValue({ questionId: 'saved-q-101' })
    vi.mocked(examPreparationService.savePaper).mockResolvedValue({ id: existingPaper.id })

    render(
      <ExamPaperAuthoringDialog
        preparation={{ courseId: 'course-ent', courseCode: 'ENT104', title: 'Kỳ thi ENT104' }}
        assignment={null}
        blueprint={blueprint}
        clos={fallbackClos}
        paper={existingPaper}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    )

    fireEvent.change(screen.getByLabelText('Tiêu đề'), {
      target: { value: 'Speaking Part 1 Updated' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))

    await waitFor(() => {
      expect(questionService.updateDraft).toHaveBeenCalledWith(
        'saved-q-101',
        expect.objectContaining({
          title: 'Speaking Part 1 Updated',
          cloId: null,
        }),
      )
    })
    expect(examPreparationService.createQuestion).not.toHaveBeenCalled()
    expect(examPreparationService.savePaper).toHaveBeenCalledWith('paper-ent-1', ['saved-q-101'])
  })

  it('[P0-11 & P1-21] CreatePracticeQuestionForm allows English AI generation with 0 CLOs, blocks flat AI save on complex Official Exam archetypes, and validates freeform Cloze passages', async () => {
    currentAuthState.user = {
      id: '00000000-0000-4000-8000-000000000012',
      fullName: 'Giảng viên ENG',
      email: 'gv.eng@fpt.edu.vn',
      role: 'Instructor',
    }
    const entCourseId = '11111111-1111-4111-8111-111111111101'
    vi.mocked(courseService.getLecturerCourses).mockResolvedValue([
      {
        id: entCourseId,
        code: 'ENT203',
        name: 'English Level 2',
      },
    ])
    vi.mocked(courseCloService.list).mockResolvedValue([])
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([
      {
        id: 'qt-multi',
        courseId: entCourseId,
        code: 'PART2_MULTI',
        name: 'Listening Multi-Question',
        description: null,
        displayOrder: 1,
        usageCount: 0,
        archetypeCode: 'STIMULUS_MULTI_ORAL',
        isActive: true,
        createdBy: null,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 'qt-cloze',
        courseId: entCourseId,
        code: 'PART1_CLOZE',
        name: 'Read Aloud Cloze',
        description: null,
        displayOrder: 2,
        usageCount: 0,
        archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
        isActive: true,
        createdBy: null,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ])
    vi.mocked(questionService.generateFromClo).mockResolvedValue({
      courseId: entCourseId,
      courseCode: 'ENT203',
      generatedCount: 1,
      source: 'flm_api',
      questions: [
        {
          tempId: 'tmp-1',
          title: 'Generated English Question',
          content: 'Talk about your weekend routine.',
          difficulty: 'medium',
          bloomLevel: 'Understand',
          source: 'flm_api',
          usageScope: 'exam',
          modelAnswer: sampleAnswer,
          keyPoints: ['routine'],
          hasFollowUp: false,
          followUpPrompt: null,
          rubric: {
            name: 'AI Rubric',
            totalMaxScore: 10,
            criteria: [
              {
                criterionName: 'Fluency',
                description: 'Clear',
                maxScore: 5,
                weight: 0.5,
                bloomLevel: 'Understand',
                orderIndex: 1,
              },
              {
                criterionName: 'Grammar',
                description: 'Accurate',
                maxScore: 5,
                weight: 0.5,
                bloomLevel: 'Understand',
                orderIndex: 2,
              },
            ],
          },
        },
      ],
    })

    render(
      <MemoryRouter>
        <ToastHost />
        <CreatePracticeQuestionForm initialUsageScope="exam" />
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('button', { name: /Tạo bộ câu hỏi bằng AI/i }))

    // Select complex STIMULUS_MULTI_ORAL question type
    const qtDropdown = await screen.findByRole('button', { name: /Chọn Loại câu hỏi thi thật/i })
    fireEvent.click(qtDropdown)
    fireEvent.click(await screen.findByText(/Listening Multi-Question/i))
    fireEvent.change(screen.getByLabelText('Trình độ CEFR'), { target: { value: 'B1' } })

    vi.mocked(questionService.uploadQuestionAudio).mockResolvedValue({
      audioObjectKey: 'questions/source/ent203-listening.mp3',
      previewUrl: 'https://example.test/ent203-listening.mp3',
      expiresAt: '2026-12-30T00:00:00Z',
      contentType: 'audio/mpeg',
      sizeBytes: 2048,
    })
    vi.mocked(questionService.transcribeStimulusAudio).mockResolvedValue({
      courseId: entCourseId,
      audioObjectKey: 'questions/source/ent203-listening.mp3',
      transcript: 'The listening passage used for this question.',
      rawTranscript: 'The listening passage used for this question.',
      provider: 'speech',
      usedFallback: false,
      confidenceScore: 0.98,
    })
    fireEvent.change(screen.getByLabelText('Tải tệp âm thanh học liệu MP3 hoặc WAV'), {
      target: { files: [new File(['audio'], 'listening.mp3', { type: 'audio/mpeg' })] },
    })
    expect(await screen.findByLabelText('Transcript học liệu nghe')).toHaveValue(
      'The listening passage used for this question.',
    )
    fireEvent.click(screen.getByLabelText(/Tôi đã nghe và rà soát transcript/))

    // English course with 0 CLOs must NOT block AI generation
    const genBtn = screen.getByRole('button', { name: /Tạo bộ câu hỏi bằng AI/i })
    expect(genBtn).toBeEnabled()
    fireEvent.click(genBtn)

    await waitFor(() => {
      expect(questionService.generateFromClo).toHaveBeenCalledWith(
        expect.objectContaining({
          courseId: entCourseId,
          selectedCloCodes: [],
          targetBank: 'OFFICIAL',
          questionTypeId: 'qt-multi',
          audioObjectKey: 'questions/source/ent203-listening.mp3',
          verifiedTranscript: 'The listening passage used for this question.',
        }),
      )
    })

    // Step 2: flat bulk save is blocked for STIMULUS_MULTI_ORAL while editing into manual mode stays available
    expect(
      await screen.findByText(/không thể lưu trực tiếp từ bản nháp phẳng của AI/i),
    ).toBeInTheDocument()
    const saveDraftsBtn = screen.getByRole('button', { name: /Lưu 0 bản nháp đã chọn/i })
    expect(saveDraftsBtn).toBeDisabled()
    expect(questionService.createDraft).not.toHaveBeenCalled()

    // A Cloze draft can be saved while the passage is incomplete, but it cannot be sent for review yet.
    fireEvent.click(screen.getByRole('button', { name: /Quay lại/i }))
    fireEvent.click(await screen.findByRole('button', { name: /Đổi cách tạo/i }))
    fireEvent.click(await screen.findByRole('button', { name: /Soạn câu hỏi thủ công/i }))
    const qtDropdownManual = await screen.findByRole('button', {
      name: /Listening Multi-Question|Chọn Loại câu hỏi thi thật/i,
    })
    fireEvent.click(qtDropdownManual)
    fireEvent.click(await screen.findByText(/Read Aloud Cloze/i))

    fireEvent.change(screen.getByLabelText(/^Tiêu đề/i), {
      target: { value: 'Cloze without blank' },
    })
    fireEvent.change(screen.getByLabelText(/Nội dung câu hỏi · Đoạn 1/i), {
      target: { value: 'A passage is still being written.' },
    })
    vi.mocked(questionService.createDraft).mockResolvedValue({ questionId: 'draft-cloze-1' })
    fireEvent.click(screen.getByRole('button', { name: /Lưu thành bản nháp/i }))
    expect(
      await screen.findByText(/Đã lưu bản nháp câu hỏi vào kho đề thi thật/i),
    ).toBeInTheDocument()
    expect(questionService.createDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Cloze without blank',
        content: 'A passage is still being written.',
      }),
    )

    fireEvent.click(screen.getByRole('button', { name: /Gửi Trưởng Bộ môn duyệt/i }))
    expect(
      await screen.findByText(/Mỗi đoạn cần ít nhất một marker hợp lệ và số marker phải khớp/i),
    ).toBeInTheDocument()
    expect(questionService.batchSubmitForReview).not.toHaveBeenCalled()
  })

  it('[P1-26] useSignalR bumps reconnectVersion on connection close so consumers re-poll grading status', async () => {
    const { result } = renderHook(() => useSignalR('sess-signalr-1'))

    await waitFor(() => {
      expect(result.current.status).toBe('connected')
    })
    const versionBeforeClose = result.current.reconnectVersion

    act(() => {
      mockPracticeHub.triggerClose()
    })

    await waitFor(() => {
      expect(result.current.status).toBe('offline')
      expect(result.current.reconnectVersion).toBe(versionBeforeClose + 1)
    })
  })

  it('[P1-27] PracticeSessionScorecard never subtracts points when follow-up score is lower than main score', () => {
    const session: PracticeSessionDetail = {
      sessionId: 'ps-non-penalizing',
      studentId: 'student-1',
      studentName: 'Sinh viên Test',
      courseId: 'course-1',
      courseCode: 'PRN231',
      courseName: 'PRN231',
      practiceMode: 'per_question',
      status: 'completed',
      transcriptBufferSeconds: 60,
      startedAt: '2026-12-01T08:00:00Z',
      endedAt: '2026-12-01T08:15:00Z',
      totalScore: 8.0,
      questions: [
        {
          questionId: 'q-main-1',
          content: 'Explain DI lifetimes in ASP.NET Core.',
          difficulty: 'medium',
          bloomLevel: 'Apply',
          cloCode: 'CLO1',
          rubricCriteria: ['Concept'],
        },
      ],
      answers: [
        {
          answerId: 'ans-main-1',
          questionId: 'q-main-1',
          answerText: 'Singleton, Scoped, and Transient lifetimes.',
          isFollowUp: false,
          parentAnswerId: null,
          status: 'graded',
          totalScore: 8.0,
          confidenceScore: 0.95,
          isSuspicious: false,
          feedback: 'Good explanation.',
          criteriaScores: [
            {
              criterionId: 'c1',
              criterionName: 'Concept',
              score: 8.0,
              maxScore: 10,
              comment: 'Solid',
            },
          ],
          submittedAt: '2026-12-01T08:05:00Z',
          needsFollowUp: true,
          followUpPrompt: 'Give an example of Scoped.',
        },
        {
          answerId: 'ans-fu-1',
          questionId: 'q-main-1',
          answerText: 'I am not sure.',
          isFollowUp: true,
          parentAnswerId: 'ans-main-1',
          status: 'graded',
          totalScore: 2.0,
          confidenceScore: 0.9,
          isSuspicious: false,
          feedback: 'Incomplete follow-up.',
          criteriaScores: [
            {
              criterionId: 'c1',
              criterionName: 'Concept',
              score: 2.0,
              maxScore: 10,
              comment: 'Short',
            },
          ],
          submittedAt: '2026-12-01T08:07:00Z',
          needsFollowUp: false,
          followUpPrompt: null,
        },
      ],
    }

    render(<PracticeSessionScorecard session={session} />)
    expect(screen.getAllByText(/8\.0/).length).toBeGreaterThan(0)
    expect(screen.queryByText(/6\.2/)).not.toBeInTheDocument()
  })

  it('[P1-31] StudentDashboardPage KPI includes completed Mock Exam sessions in total count and average score', async () => {
    currentAuthState.user = {
      id: '00000000-0000-4000-8000-000000000002',
      fullName: 'Trần Sinh Viên',
      email: 'sv@fpt.edu.vn',
      role: 'Student',
    }
    vi.mocked(studentOverviewService.getCourses).mockResolvedValue([
      { id: 'c1', code: 'PRN231', name: 'Web API', credits: 3, isActive: true },
    ])
    vi.mocked(classService.listMyClasses).mockResolvedValue([])
    vi.mocked(classService.listSemesters).mockResolvedValue([
      {
        id: 'sem-1',
        code: 'FA26',
        name: 'Fall 2026',
        startDate: '2026-09-01',
        endDate: '2026-12-31',
        isActive: true,
      },
    ])
    vi.mocked(studentOverviewService.getPracticeHistory).mockResolvedValue([
      {
        sessionId: 'p-1',
        courseId: 'c1',
        courseCode: 'PRN231',
        courseName: 'Web API',
        practiceMode: 'on_demand',
        status: 'completed',
        averageScore: 6.0,
        startedAt: '2026-12-01T08:00:00Z',
        endedAt: '2026-12-01T08:10:00Z',
        totalQuestions: 3,
        answeredQuestions: 3,
      },
    ])
    vi.mocked(mockExamService.getHistory).mockResolvedValue({
      items: [
        {
          sessionId: 'm-1',
          courseId: 'c1',
          courseCode: 'PRN231',
          courseName: 'Web API',
          startedAt: '2026-12-02T08:00:00Z',
          durationMinutes: 20,
          totalScore: 9.0,
          status: 'graded',
          answeredQuestions: 5,
          totalQuestions: 5,
        },
      ],
      pageIndex: 1,
      pageSize: 10,
      totalCount: 1,
      totalPages: 1,
    })
    vi.mocked(inClassShiftService.listStudentShifts).mockResolvedValue([])
    vi.mocked(apiClient.get).mockResolvedValue({
      data: { officialExamTickets: [], courseQuotas: [] },
    } as never)

    render(
      <MemoryRouter>
        <StudentDashboardPage />
      </MemoryRouter>,
    )

    // 1 completed practice (6.0) + 1 completed mock exam (9.0) => 02 Phiên & 7.5/10 average
    expect(await screen.findByText('02')).toBeInTheDocument()
    expect(screen.getByText('7.5')).toBeInTheDocument()
  })

  it('[P1-33] InClassShiftResultsPage subscribes to InClassShiftClosed and refreshes immediately', async () => {
    currentAuthState.user = {
      id: '00000000-0000-4000-8000-000000000015',
      fullName: 'Giảng viên Lớp',
      email: 'gv.class@fpt.edu.vn',
      role: 'Instructor',
    }
    vi.mocked(inClassShiftService.getShift)
      .mockResolvedValueOnce({
        id: 'shift-close-1',
        classId: 'cls-1',
        className: 'SE1801',
        courseCode: 'SWT301',
        title: 'Ca kiểm tra 1',
        description: '',
        status: 'ACTIVE',
        isLocked: false,
        startTime: '2026-12-20T08:00:00Z',
        durationMinutes: 45,
        examDurationMinutes: 15,
        questionCount: 2,
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        isAutoPublishGrades: false,
        questionPoolMode: 'ALL_COURSE_BANK',
        selectedDifficulties: ['medium'],
        selectedCloIds: [],
        passwordRotationSeconds: 300,
        gracePeriodSeconds: 60,
        joinedCount: 1,
        submittedCount: 1,
        createdAt: '2026-12-20T07:00:00Z',
      })
      .mockResolvedValue({
        id: 'shift-close-1',
        classId: 'cls-1',
        className: 'SE1801',
        courseCode: 'SWT301',
        title: 'Ca kiểm tra 1',
        description: '',
        status: 'CLOSED',
        isLocked: false,
        startTime: '2026-12-20T08:00:00Z',
        durationMinutes: 45,
        examDurationMinutes: 15,
        questionCount: 2,
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        isAutoPublishGrades: false,
        questionPoolMode: 'ALL_COURSE_BANK',
        selectedDifficulties: ['medium'],
        selectedCloIds: [],
        passwordRotationSeconds: 300,
        gracePeriodSeconds: 60,
        joinedCount: 1,
        submittedCount: 1,
        createdAt: '2026-12-20T07:00:00Z',
      })
    vi.mocked(inClassShiftService.listSubmissions).mockResolvedValue([])

    render(
      <MemoryRouter initialEntries={['/lecturer/in-class-shifts/shift-close-1/results']}>
        <Routes>
          <Route
            path="/lecturer/in-class-shifts/:shiftId/results"
            element={<InClassShiftResultsPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(mockShiftHub.connection.on).toHaveBeenCalledWith(
        'InClassShiftClosed',
        expect.any(Function),
      )
    })

    const initialCalls = vi.mocked(inClassShiftService.getShift).mock.calls.length
    act(() => {
      mockShiftHub.emit('InClassShiftClosed')
    })

    await waitFor(() => {
      expect(vi.mocked(inClassShiftService.getShift).mock.calls.length).toBeGreaterThan(
        initialCalls,
      )
    })
  })

  it('[P1-14 FE] AdminUsersPage disables Cấp lại MK on the currently logged-in Admin row', async () => {
    currentAuthState.user = {
      id: 'admin-self-id',
      fullName: 'Admin Tự Thân',
      email: 'self@fpt.edu.vn',
      role: 'Admin',
    }
    vi.mocked(adminService.getUsers).mockResolvedValue({
      items: [
        {
          id: 'admin-self-id',
          email: 'self@fpt.edu.vn',
          fullName: 'Admin Tự Thân',
          role: 'admin',
          isActive: true,
          mustChangePassword: false,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
        {
          id: 'other-user-id',
          email: 'lecturer@fpt.edu.vn',
          fullName: 'Giảng viên Khác',
          role: 'lecturer',
          isActive: true,
          mustChangePassword: false,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
      totalCount: 2,
      page: 1,
      pageSize: 20,
      totalPages: 1,
    })

    render(
      <MemoryRouter initialEntries={['/admin/users']}>
        <AdminUsersPage />
      </MemoryRouter>,
    )

    await screen.findAllByText('Admin Tự Thân')
    const resetButtons = screen.getAllByRole('button', { name: /Cấp lại MK/i })
    // Both desktop + mobile render 2 rows each = 4 buttons; self buttons must be disabled, other buttons enabled
    const disabledResetBtns = resetButtons.filter((btn) => (btn as HTMLButtonElement).disabled)
    const enabledResetBtns = resetButtons.filter((btn) => !(btn as HTMLButtonElement).disabled)
    expect(disabledResetBtns.length).toBe(2)
    expect(enabledResetBtns.length).toBe(2)
  })

  it('[P1-17 FE] AdminCoursesPage filters by course_offerings and auto-syncs/clears Department Head when AcademicProgramId changes in edit dialog', async () => {
    currentAuthState.user = {
      id: 'admin-self-id',
      fullName: 'Admin',
      email: 'admin@fpt.edu.vn',
      role: 'Admin',
    }
    vi.mocked(adminService.getSemesters).mockResolvedValue([
      {
        id: 'sem-fa26',
        code: 'FA26',
        name: 'Fall 2026',
        startDate: '2026-09-01',
        endDate: '2026-12-31',
        isActive: true,
        createdAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 'sem-sp27',
        code: 'SP27',
        name: 'Spring 2027',
        startDate: '2027-01-01',
        endDate: '2027-04-30',
        isActive: false,
        createdAt: '2026-01-01T00:00:00Z',
      },
    ])
    vi.mocked(adminService.getAcademicPrograms).mockResolvedValue([
      {
        id: 'prog-se',
        code: 'SE',
        name: 'Software Engineering',
        departmentHeadUserId: 'dh-se',
        departmentHeadName: 'Trưởng BM SE',
        coursesCount: 1,
        isActive: true,
      },
      {
        id: 'prog-ent',
        code: 'ENT',
        name: 'English',
        departmentHeadUserId: 'dh-ent',
        departmentHeadName: 'Trưởng BM ENT',
        coursesCount: 0,
        isActive: true,
      },
    ])
    vi.mocked(adminService.getDepartmentHeads).mockResolvedValue([
      {
        id: 'dh-se',
        email: 'dh.se@fpt.edu.vn',
        fullName: 'Trưởng BM SE',
        role: 'department_head',
        isActive: true,
        mustChangePassword: false,
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
      {
        id: 'dh-ent',
        email: 'dh.ent@fpt.edu.vn',
        fullName: 'Trưởng BM ENT',
        role: 'department_head',
        isActive: true,
        mustChangePassword: false,
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
    ])
    vi.mocked(adminService.getCourses).mockResolvedValue([
      {
        id: 'course-prn',
        code: 'PRN231',
        name: 'Building Web API',
        credits: 3,
        academicProgramId: 'prog-se',
        departmentHeadUserId: 'dh-se',
        departmentHeadName: 'Trưởng BM SE',
        semesterId: 'sem-fa26',
        maxMockExamsPerDay: 3,
        mockExamDurationMinutes: 30,
        mockExamTotalQuestions: 5,
        hasFollowUp: true,
        examInputMode: 'VoiceOnly',
        isActive: true,
      },
    ])
    vi.mocked(adminService.getSemesterCourseOfferings).mockResolvedValue([
      {
        courseId: 'course-prn',
        code: 'PRN231',
        name: 'Building Web API',
        isSelected: true,
        isActive: true,
      } as never,
    ])

    render(
      <MemoryRouter initialEntries={['/admin/courses?semester=sem-sp27']}>
        <AdminCoursesPage />
      </MemoryRouter>,
    )

    // Course belongs to sem-fa26 directly, but is offered in sem-sp27 via course_offerings => must remain visible
    const prnNodes = await screen.findAllByText('PRN231')
    expect(prnNodes.length).toBeGreaterThan(0)
    await waitFor(() => {
      expect(adminService.getSemesterCourseOfferings).toHaveBeenCalledWith('sem-sp27', true)
    })

    // Open Edit Course dialog on the PRN231 row (not the Academic Program edit button above it)
    const courseRow = prnNodes[0].closest('tr')
    expect(courseRow).not.toBeNull()
    const courseEditBtn = Array.from(courseRow!.querySelectorAll('button')).find((btn) =>
      /Sửa/i.test(btn.textContent ?? ''),
    )
    expect(courseEditBtn).toBeDefined()
    fireEvent.click(courseEditBtn!)

    const programSelect = (await screen.findByLabelText('Chương trình đào tạo')) as HTMLSelectElement
    const deptHeadSelect = screen.getByLabelText('Trưởng bộ môn phụ trách') as HTMLSelectElement
    expect(deptHeadSelect.value).toBe('dh-se')

    fireEvent.change(programSelect, { target: { value: 'prog-ent' } })
    expect(deptHeadSelect.value).toBe('dh-ent')

    fireEvent.change(programSelect, { target: { value: '' } })
    expect(deptHeadSelect.value).toBe('')
  })
})
