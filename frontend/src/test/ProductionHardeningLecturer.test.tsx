import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WaveformPlayer } from '@/components/audio/WaveformPlayer'
import { AppealRegradeEvidenceDrawer } from '@/components/appeals/AppealRegradeEvidenceDrawer'
import { AppealManagementPage } from '@/pages/lecturer/AppealManagementPage'
import { QuestionStudioPage } from '@/pages/lecturer/QuestionStudioPage'
import { useAuth } from '@/hooks/useAuth'
import { officialExamService } from '@/services/officialExam.service'
import { appealsService } from '@/services/appeals.service'
import { questionService } from '@/services/question.service'
import { courseService } from '@/services/course.service'
import { courseCloService } from '@/services/courseClo.service'
import type { AuthContextType } from '@/context/auth-context'
import type { Appeal, AppealAllocationProposal } from '@/types/appeal.types'
import type { AuditEvidenceItem } from '@/types/officialExam.types'
import type { QuestionDetail, QuestionSummary } from '@/types/rubric.types'

vi.mock('@/hooks/useAuth', () => ({
  useAuth: vi.fn(),
}))

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getAudioPlaybackUrl: vi.fn(),
  },
}))

vi.mock('@/services/appeals.service', () => ({
  appealsService: {
    list: vi.fn(),
    getById: vi.fn(),
    getEvidence: vi.fn(),
    getAllocationProposal: vi.fn(),
    assignLecturer: vi.fn(),
    batchAssign: vi.fn(),
    regrade: vi.fn(),
    review: vi.fn(),
  },
}))

vi.mock('@/services/question.service', () => ({
  questionService: {
    getQuestions: vi.fn(),
    getMyApprovedQuestions: vi.fn(),
    getQuestionById: vi.fn(),
    batchSubmitForReview: vi.fn(),
    batchSubmitReview: vi.fn(),
    reviewDecision: vi.fn(),
    batchApprovePendingQuestions: vi.fn(),
    deleteDraft: vi.fn(),
    setQuestionActive: vi.fn(),
  },
}))

vi.mock('@/services/course.service', () => ({
  courseService: {
    getLecturerCourses: vi.fn(),
  },
}))

vi.mock('@/services/courseClo.service', () => ({
  courseCloService: {
    getManagedCourses: vi.fn(),
    getCurrentSemesterManagedCourses: vi.fn(),
    list: vi.fn(),
  },
}))

vi.mock('@/pages/lecturer/CreateQuestionPage', () => ({
  CreatePracticeQuestionDialog: () => null,
}))

vi.mock('@/components/question/EditQuestionDraftDialog', () => ({
  EditQuestionDraftDialog: () => null,
}))

vi.mock('@/components/question/SentReviewRequestsDialog', () => ({
  SentReviewRequestsDialog: () => null,
}))

function buildInstructorAuth(): AuthContextType {
  return {
    user: {
      id: '11111111-1111-4111-8111-111111111111',
      email: 'gv@fpt.edu.vn',
      fullName: 'Giảng viên Kiểm thử',
      role: 'Instructor',
    },
    token: 'token',
    isAuthenticated: true,
    isLoading: false,
    authError: null,
    isStudent: false,
    isInstructor: true,
    isDepartmentHead: false,
    isExaminationOfficer: false,
    isProctor: false,
    isAdmin: false,
    loginWithPassword: vi.fn(async () => {}),
    loginWithGoogle: vi.fn(async () => {}),
    changePassword: vi.fn(async () => {}),
    logout: vi.fn(async () => {}),
    hasRole: vi.fn(() => true),
  }
}

function buildQuestionSummary(overrides: Partial<QuestionSummary> = {}): QuestionSummary {
  return {
    id: 'q-exam-1',
    courseId: 'course-1',
    courseCode: 'SWP391',
    title: 'Câu hỏi thi thật 1',
    difficulty: 'medium',
    bloomLevel: 'Apply',
    source: 'manual',
    approvalStatus: 'DRAFT',
    submittedBy: '11111111-1111-4111-8111-111111111111',
    approvedBy: null,
    createdAt: '2026-11-20T00:00:00Z',
    totalRubricScore: 10,
    usageScope: 'exam',
    questionTypeId: 'qt-theory',
    questionTypeName: 'Lý thuyết cốt lõi',
    ...overrides,
  }
}

function buildQuestionDetail(summary: QuestionSummary, content: string): QuestionDetail {
  return {
    id: summary.id,
    courseId: summary.courseId,
    courseCode: summary.courseCode,
    rubricId: 'rubric-1',
    title: summary.title,
    content,
    sampleAnswer: 'Đáp án mẫu đủ dài tối thiểu năm mươi ký tự cho câu hỏi kiểm thử này.',
    keyPoints: ['Ý chính 1'],
    difficulty: summary.difficulty,
    bloomLevel: summary.bloomLevel,
    source: summary.source,
    approvalStatus: summary.approvalStatus,
    submittedBy: summary.submittedBy,
    submittedByName: 'Giảng viên Kiểm thử',
    approvedBy: null,
    approvedByName: null,
    reviewNotes: null,
    isActive: true,
    createdAt: summary.createdAt,
    usageScope: summary.usageScope,
    questionTypeId: summary.questionTypeId,
    questionTypeName: summary.questionTypeName,
    rubric: {
      id: 'rubric-1',
      name: 'Rubric chuẩn',
      description: null,
      totalMaxScore: 10,
      criteria: [
        {
          id: 'c-1',
          criterionName: 'Khái niệm',
          description: '',
          maxScore: 5,
          weight: 0.5,
          bloomLevel: 'Apply',
          orderIndex: 1,
        },
        {
          id: 'c-2',
          criterionName: 'Ví dụ',
          description: '',
          maxScore: 5,
          weight: 0.5,
          bloomLevel: 'Apply',
          orderIndex: 2,
        },
      ],
    },
  }
}

describe('Production Hardening — Lecturer Audio, Appeals & Question Studio', () => {
  const originalFetch = globalThis.fetch
  const originalAudioContext = window.AudioContext

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(useAuth).mockReturnValue(buildInstructorAuth())
    vi.mocked(courseService.getLecturerCourses).mockResolvedValue([
      { id: 'course-1', code: 'SWP391', name: 'Software Development Project' },
    ])
    vi.mocked(courseCloService.getManagedCourses).mockResolvedValue([
      { id: 'course-1', code: 'SWP391', name: 'Software Development Project' },
    ])
    vi.mocked(courseCloService.getCurrentSemesterManagedCourses).mockResolvedValue([
      { id: 'course-1', code: 'SWP391', name: 'Software Development Project' },
    ])
  })

  afterEach(() => {
    cleanup()
    globalThis.fetch = originalFetch
    window.AudioContext = originalAudioContext
  })

  it('WaveformPlayer falls back to decoded AudioBuffer.duration when WebM audio.duration is Infinity', async () => {
    globalThis.fetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(new ArrayBuffer(16), { status: 200 }))

    const closeMock = vi.fn(async () => {})
    class FakeAudioContext {
      decodeAudioData = vi.fn(async () => ({
        duration: 42.5,
        getChannelData: () => new Float32Array(960).fill(0.5),
      }))
      close = closeMock
    }
    window.AudioContext = FakeAudioContext as unknown as typeof AudioContext

    const { container } = render(
      <WaveformPlayer
        audioUrl="https://r2.example.com/01_SE180001.webm"
        hashSha256={'a'.repeat(64)}
        studentCode="SE180001"
        seatNumber={1}
        ticketId="ticket-webm"
        submissionId="sub-webm"
      />,
    )

    expect(await screen.findByText(/42\.5 giây · 0%/)).toBeInTheDocument()

    const audio = container.querySelector('audio') as HTMLAudioElement
    Object.defineProperty(audio, 'duration', { value: Number.POSITIVE_INFINITY, configurable: true })
    Object.defineProperty(audio, 'currentTime', { value: 21.25, configurable: true })
    fireEvent.loadedMetadata(audio)
    fireEvent.timeUpdate(audio)

    expect(await screen.findByText(/42\.5 giây · 50%/)).toBeInTheDocument()
    expect(closeMock).toHaveBeenCalled()
  })

  it('WaveformPlayer aborts in-flight fetch on unmount without constructing AudioContext', () => {
    let capturedSignal: AbortSignal | undefined
    globalThis.fetch = vi.fn<typeof fetch>((_input, init) => {
      capturedSignal = init?.signal ?? undefined
      return new Promise<Response>(() => {})
    })
    const audioContextCtor = vi.fn()
    window.AudioContext = audioContextCtor as unknown as typeof AudioContext

    const { unmount } = render(
      <WaveformPlayer
        audioUrl="https://r2.example.com/slow.webm"
        studentCode="SE180002"
        seatNumber={2}
        ticketId="ticket-abort"
      />,
    )

    expect(capturedSignal).toBeDefined()
    expect(capturedSignal?.aborted).toBe(false)
    unmount()
    expect(capturedSignal?.aborted).toBe(true)
    expect(audioContextCtor).not.toHaveBeenCalled()
  })

  it('WaveformPlayer uses unique aria-labelledby IDs, pauses sibling players on play, retries on CORS TypeError, and blocks unsafe URLs', async () => {
    globalThis.fetch = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue(new Response(new ArrayBuffer(8), { status: 200 }))

    vi.mocked(officialExamService.getAudioPlaybackUrl).mockResolvedValue({
      ticketId: 'ticket-cors',
      submissionId: 'sub-cors',
      downloadUrl: 'https://r2.example.com/fresh-after-cors.webm',
      audioHashSha256: 'hash-fresh',
      expiresAt: '2099-01-01T00:15:00Z',
    })

    const { container } = render(
      <div>
        <WaveformPlayer
          audioUrl="https://r2.example.com/expired-cors.webm"
          studentCode="SE180003"
          seatNumber={3}
          ticketId="ticket-cors"
          submissionId="sub-cors"
        />
        <WaveformPlayer
          audioUrl="https://r2.example.com/other-track.webm"
          studentCode="SE180004"
          seatNumber={4}
          ticketId="ticket-other"
          submissionId="sub-other"
        />
        <WaveformPlayer
          audioUrl="//evil.example/phish.webm"
          studentCode="SE180005"
          seatNumber={5}
        />
      </div>,
    )

    // CORS TypeError triggers one auto-refresh with submissionId
    await waitFor(() =>
      expect(officialExamService.getAudioPlaybackUrl).toHaveBeenCalledWith(
        'ticket-cors',
        'sub-cors',
      ),
    )
    expect(officialExamService.getAudioPlaybackUrl).toHaveBeenCalledTimes(1)

    const audios = container.querySelectorAll('audio')
    // Third player with protocol-relative // URL must NOT render <audio>
    expect(audios).toHaveLength(2)
    await waitFor(() =>
      expect(audios[0]).toHaveAttribute('src', 'https://r2.example.com/fresh-after-cors.webm'),
    )

    // Unique aria-labelledby IDs across all 3 sections
    const sections = container.querySelectorAll('section[aria-labelledby]')
    const ids = Array.from(sections).map((el) => el.getAttribute('aria-labelledby'))
    expect(new Set(ids).size).toBe(3)

    // Playing player 1 pauses player 2
    const pause1 = vi.spyOn(audios[0], 'pause').mockImplementation(() => {})
    const pause2 = vi.spyOn(audios[1], 'pause').mockImplementation(() => {})
    fireEvent.play(audios[0])
    expect(pause2).toHaveBeenCalledTimes(1)
    expect(pause1).not.toHaveBeenCalled()
  })

  it('AppealRegradeEvidenceDrawer supports multi-question mainSubmissions[] and forwards active submissionId on audio refresh', async () => {
    globalThis.fetch = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => new Response(new ArrayBuffer(8), { status: 200 }))

    const multiEvidence: AuditEvidenceItem = {
      ticketId: 'ticket-appeal-v3',
      studentCode: 'SE180888',
      fullName: 'Phạm Hoàng Nam',
      seatNumber: 8,
      status: 'PUBLISHED',
      audioR2Url: 'https://r2.example.com/q2.webm',
      audioHashSha256: 'hash-q2',
      transcriptWhisper: 'Transcript câu 2',
      aiScore: 7.4,
      finalScore: 7.4,
      ticketTotalAiScore: 7.4,
      ticketTotalFinalScore: 7.4,
      confidenceScore: 0.85,
      isSuspicious: false,
      suspiciousReason: null,
      cotTrace: 'Trace câu 2',
      isLocked: true,
      submissionId: 'sub-q2',
      mainSubmissions: [
        {
          submissionId: 'sub-q1',
          examQuestionId: 'eq-1',
          orderIndex: 1,
          questionTitle: 'Câu hỏi Lý thuyết',
          questionContent: 'Trình bày nguyên lý SOLID.',
          questionImageUrl: null,
          questionImageDescription: null,
          audioR2Url: 'https://r2.example.com/q1.webm',
          audioHashSha256: 'hash-q1',
          transcriptWhisper: 'Transcript câu 1 gốc',
          timestampsWhisper: null,
          aiScore: 8.0,
          confidenceScore: 0.9,
          isSuspicious: false,
          suspiciousReason: null,
          finalScore: 8.0,
          cotTrace: 'Trace câu 1 gốc',
          sectionId: 'sec-1',
          sectionOrderIndex: 1,
          sectionTitle: 'Lý thuyết nền tảng',
          questionTypeName: 'Lý thuyết cốt lõi',
          maxPoints: 4,
          weightedAiScore: 3.2,
          weightedFinalScore: 3.2,
        },
        {
          submissionId: 'sub-q2',
          examQuestionId: 'eq-2',
          orderIndex: 2,
          questionTitle: 'Câu hỏi Thiết kế',
          questionContent: 'Thiết kế hệ thống hàng đợi chấm thi.',
          questionImageUrl: null,
          questionImageDescription: null,
          audioR2Url: 'https://r2.example.com/q2.webm',
          audioHashSha256: 'hash-q2',
          transcriptWhisper: 'Transcript câu 2 gốc',
          timestampsWhisper: null,
          aiScore: 7.0,
          confidenceScore: 0.85,
          isSuspicious: false,
          suspiciousReason: null,
          finalScore: 7.0,
          cotTrace: 'Trace câu 2 gốc',
          sectionId: 'sec-2',
          sectionOrderIndex: 2,
          sectionTitle: 'Thiết kế hệ thống',
          questionTypeName: 'Thiết kế kiến trúc',
          maxPoints: 6,
          weightedAiScore: 4.2,
          weightedFinalScore: 4.2,
        },
      ],
    }

    vi.mocked(appealsService.getEvidence).mockResolvedValue(multiEvidence)
    vi.mocked(officialExamService.getAudioPlaybackUrl).mockResolvedValue({
      ticketId: 'ticket-appeal-v3',
      submissionId: 'sub-q2',
      downloadUrl: 'https://r2.example.com/q2-refreshed.webm',
      audioHashSha256: 'hash-q2',
      expiresAt: '2099-01-01T00:15:00Z',
    })

    const { container } = render(
      <AppealRegradeEvidenceDrawer
        appealId="appeal-v3-1"
        studentCode="SE180888"
        studentName="Phạm Hoàng Nam"
        open
        onClose={vi.fn()}
      />,
    )

    expect(await screen.findByText('Transcript câu 1 gốc')).toBeInTheDocument()
    expect(screen.getByText(/Phần 1: Lý thuyết nền tảng/)).toBeInTheDocument()
    expect(screen.getByText(/Trọng số: 4\.00 đ/)).toBeInTheDocument()
    expect(container.querySelector('audio')).toHaveAttribute('src', 'https://r2.example.com/q1.webm')

    // Switch to Câu 2 tab
    fireEvent.click(screen.getByRole('tab', { name: /Câu 2/ }))
    expect(await screen.findByText('Transcript câu 2 gốc')).toBeInTheDocument()
    expect(screen.getByText(/Phần 2: Thiết kế hệ thống/)).toBeInTheDocument()
    expect(screen.getByText(/Trọng số: 6\.00 đ/)).toBeInTheDocument()

    const audioQ2 = container.querySelector('audio') as HTMLAudioElement
    expect(audioQ2).toHaveAttribute('src', 'https://r2.example.com/q2.webm')

    fireEvent.error(audioQ2)
    await waitFor(() =>
      expect(officialExamService.getAudioPlaybackUrl).toHaveBeenCalledWith(
        'ticket-appeal-v3',
        'sub-q2',
      ),
    )
  })

  it('QuestionStudioPage supports usageScope=exam in mine tab, renders questionTypeName chip, and guards openDetail against stale responses', async () => {
    const q1 = buildQuestionSummary({ id: 'q-slow', title: 'Câu hỏi thi thật 1' })
    const q2 = buildQuestionSummary({
      id: 'q-fast',
      title: 'Câu hỏi thi thật 2',
      questionTypeName: 'Thiết kế hệ thống',
    })

    vi.mocked(questionService.getQuestions).mockImplementation(async (params) => {
      if (params?.usageScope === 'exam') {
        return {
          items: [q1, q2],
          totalCount: 2,
          pageNumber: 1,
          pageSize: 12,
          totalPages: 1,
        }
      }
      return {
        items: [],
        totalCount: 0,
        pageNumber: 1,
        pageSize: 12,
        totalPages: 1,
      }
    })

    let resolveSlow!: (detail: QuestionDetail) => void
    const slowPromise = new Promise<QuestionDetail>((resolve) => {
      resolveSlow = resolve
    })

    vi.mocked(questionService.getQuestionById).mockImplementation((id) => {
      if (id === 'q-slow') return slowPromise
      return Promise.resolve(buildQuestionDetail(q2, 'NỘI DUNG CÂU HỎI NHANH HỢP LỆ'))
    })

    render(
      <MemoryRouter initialEntries={['/lecturer/questions']}>
        <QuestionStudioPage />
      </MemoryRouter>,
    )

    // Switch scope filter to 'exam' while on "Câu hỏi của tôi"
    const scopeButton = await screen.findByRole('button', { name: /Lọc loại ngân hàng câu hỏi/i })
    fireEvent.click(scopeButton)
    fireEvent.click(await screen.findByRole('option', { name: 'Câu chính thức' }))

    expect(await screen.findByText('Câu hỏi thi thật 1')).toBeInTheDocument()
    expect(screen.getByText('Lý thuyết cốt lõi')).toBeInTheDocument()
    expect(screen.getByText('Thiết kế hệ thống')).toBeInTheDocument()
    expect(questionService.getQuestions).toHaveBeenCalledWith(
      expect.objectContaining({
        usageScope: 'exam',
        submittedBy: '11111111-1111-4111-8111-111111111111',
      }),
    )

    // Rapidly click q-slow then q-fast -> stale q-slow resolving later MUST NOT overwrite q-fast
    fireEvent.click(screen.getByText('Câu hỏi thi thật 1'))
    fireEvent.click(screen.getByText('Câu hỏi thi thật 2'))

    expect(await screen.findByText('NỘI DUNG CÂU HỎI NHANH HỢP LỆ')).toBeInTheDocument()

    resolveSlow(buildQuestionDetail(q1, 'NỘI DUNG CŨ BỊ TRỄ KHÔNG ĐƯỢC GHI ĐÈ'))
    await waitFor(() => {
      expect(screen.getByText('NỘI DUNG CÂU HỎI NHANH HỢP LỆ')).toBeInTheDocument()
    })
    expect(screen.queryByText('NỘI DUNG CŨ BỊ TRỄ KHÔNG ĐƯỢC GHI ĐÈ')).toBeNull()
  })

  it('AppealManagementPage dynamically recomputes <=24 lecturer quota when proposalOverrides change', async () => {
    vi.mocked(useAuth).mockReturnValue({
      ...buildInstructorAuth(),
      user: {
        id: 'eo-quota-1',
        email: 'eo@fpt.edu.vn',
        fullName: 'Cán bộ Khảo thí',
        role: 'ExaminationOfficer',
      },
      isInstructor: false,
      isExaminationOfficer: true,
      hasRole: vi.fn<AuthContextType['hasRole']>((roles) =>
        Array.isArray(roles)
          ? roles.includes('ExaminationOfficer')
          : roles === 'ExaminationOfficer',
      ),
    })

    const appealA: Appeal = {
      id: 'appeal-a',
      ticketId: 'ticket-a',
      studentId: 'st-a',
      studentCode: 'SE180101',
      studentName: 'Nguyễn Minh A',
      sessionId: 'session-1',
      sessionTitle: 'SWP391 · FE',
      submissionId: null,
      reason: 'Đề nghị xem lại tiêu chí 2.',
      status: 'SUBMITTED_TO_EXAM_OFFICE',
      assignedTo: null,
      assignedToName: '',
      reviewedBy: null,
      reviewedByName: null,
      decision: null,
      originalScore: 6.0,
      proposedScore: null,
      reviewNotes: null,
      createdAt: '2026-11-20T08:00:00Z',
      updatedAt: '2026-11-20T08:00:00Z',
      resolvedAt: null,
    }
    const appealB: Appeal = {
      ...appealA,
      id: 'appeal-b',
      ticketId: 'ticket-b',
      studentId: 'st-b',
      studentCode: 'SE180102',
      studentName: 'Trần Minh B',
    }

    const proposal: AppealAllocationProposal = {
      totalAppeals: 2,
      totalLecturers: 2,
      exceedsStandardQuota: false,
      lecturerSummaries: [
        {
          lecturerId: 'lec-near-cap',
          lecturerName: 'GV Gần Đủ Tải',
          email: 'near@fpt.edu.vn',
          existingActiveCount: 23,
          assignedCount: 0,
          remainingQuota: 1,
        },
        {
          lecturerId: 'lec-free',
          lecturerName: 'GV Còn Chỗ',
          email: 'free@fpt.edu.vn',
          existingActiveCount: 5,
          assignedCount: 2,
          remainingQuota: 19,
        },
      ],
      items: [
        {
          appealId: 'appeal-a',
          ticketId: 'ticket-a',
          studentCode: 'SE180101',
          studentName: 'Nguyễn Minh A',
          sessionId: 'session-1',
          sessionTitle: 'SWP391 · FE',
          initialExaminerUserId: null,
          initialExaminerName: null,
          proposedLecturerId: 'lec-free',
          proposedLecturerName: 'GV Còn Chỗ',
          originalScore: 6.0,
          reason: appealA.reason,
        },
        {
          appealId: 'appeal-b',
          ticketId: 'ticket-b',
          studentCode: 'SE180102',
          studentName: 'Trần Minh B',
          sessionId: 'session-1',
          sessionTitle: 'SWP391 · FE',
          initialExaminerUserId: null,
          initialExaminerName: null,
          proposedLecturerId: 'lec-free',
          proposedLecturerName: 'GV Còn Chỗ',
          originalScore: 6.0,
          reason: appealB.reason,
        },
      ],
    }

    vi.mocked(appealsService.list).mockResolvedValue([appealA, appealB])
    vi.mocked(appealsService.getEvidence).mockResolvedValue({
      ticketId: 'ticket-a',
      studentCode: 'SE180101',
      fullName: 'Nguyễn Minh A',
      seatNumber: 1,
      status: 'PUBLISHED',
      audioR2Url: null,
      audioHashSha256: null,
      transcriptWhisper: 'Nội dung trả lời thí sinh A.',
      aiScore: 6.0,
      confidenceScore: 0.85,
      isSuspicious: false,
      suspiciousReason: null,
      cotTrace: 'Phân tích AI.',
      finalScore: 6.0,
      isLocked: true,
    })
    vi.mocked(appealsService.getAllocationProposal).mockResolvedValue(proposal)

    render(
      <MemoryRouter initialEntries={['/examination-officer/appeals']}>
        <AppealManagementPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('SE180101')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Đề xuất phân bổ tự động/ }))

    expect(await screen.findByText('23/24')).toBeInTheDocument()
    expect(screen.getByText('7/24')).toBeInTheDocument()

    // Override appeal-a to lec-near-cap -> lec-near-cap hits 24/24 and becomes disabled in appeal-b
    const selectA = screen.getByLabelText('Chọn giảng viên chấm lại cho SE180101')
    fireEvent.change(selectA, { target: { value: 'lec-near-cap' } })

    expect(await screen.findByText('24/24')).toBeInTheDocument()
    expect(screen.getByText('6/24')).toBeInTheDocument()

    const selectB = screen.getByLabelText('Chọn giảng viên chấm lại cho SE180102')
    const nearCapOptionInB = Array.from(selectB.querySelectorAll('option')).find(
      (opt) => opt.value === 'lec-near-cap',
    )
    expect(nearCapOptionInB).toBeDisabled()
  })
})
