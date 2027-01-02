import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuditEvidencePage } from '@/pages/lecturer/AuditEvidencePage'
import { dismissToast, getToasts } from '@/components/common/toastStore'
import { useAuth } from '@/hooks/useAuth'
import { officialExamService, normalizeAuditEvidence } from '@/services/officialExam.service'
import type { AuthContextType } from '@/context/auth-context'

vi.mock('@/hooks/useAuth', () => ({
  useAuth: vi.fn(),
}))

vi.mock('@/services/officialExam.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/officialExam.service')>()
  return {
    ...actual,
    officialExamService: {
      ...actual.officialExamService,
      getShifts: vi.fn(),
      getAuditEvidence: vi.fn(),
      getShiftOverview: vi.fn().mockResolvedValue(null),
      overrideScore: vi.fn(),
      finalizeShiftGrading: vi.fn(),
    },
  }
})

function buildInstructorAuth(): AuthContextType {
  return {
    user: {
      id: '33333333-3333-4333-8333-333333333333',
      email: 'gv.word@fpt.edu.vn',
      fullName: 'Giảng viên PEN',
      role: 'Instructor',
    },
    token: 'token-word',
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

describe('AuditEvidencePage word pronunciation review blocking', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(useAuth).mockReturnValue(buildInstructorAuth())
    vi.mocked(officialExamService.getShifts).mockResolvedValue([])
  })

  afterEach(() => {
    cleanup()
    for (const item of getToasts()) dismissToast(item.id)
  })

  it('shows finalizeBlockedReason and pending-word badge when pendingWords > 0 in embedded mode', async () => {
    const candidate = normalizeAuditEvidence({
      ticketId: 't-pen-1',
      studentCode: 'SE180123',
      fullName: 'Nguyễn Văn A',
      seatNumber: 1,
      status: 'AI_GRADED',
      ticketTotalAiScore: 7.5,
      ticketTotalFinalScore: null,
      mainSubmissions: [
        {
          submissionId: 'sub-w1',
          examQuestionId: 'q-p1',
          orderIndex: 1,
          questionItemId: 'item-1',
          questionItemOrderIndex: 1,
          questionItemPrompt: 'customs',
          archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
          maxPoints: 2,
          effectiveMaxPoints: 1,
          aiScore: 10,
          finalScore: null,
          requiresPronunciationReview: true,
          answerStatus: 'RECORDED',
          pronunciationAssessmentStatus: 'SERVICE_ERROR',
          transcriptWhisper: 'customs',
        },
        {
          submissionId: 'sub-w2',
          examQuestionId: 'q-p1',
          orderIndex: 1,
          questionItemId: 'item-2',
          questionItemOrderIndex: 2,
          questionItemPrompt: 'respect',
          archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
          maxPoints: 2,
          effectiveMaxPoints: 1,
          aiScore: 10,
          finalScore: null,
          requiresPronunciationReview: true,
          answerStatus: 'RECORDED',
          pronunciationAssessmentStatus: 'PENDING',
          transcriptWhisper: 'respect',
        },
      ],
    })

    expect(candidate.mainSubmissions?.[0].pronunciationAssessmentStatus).toBe('SERVICE_ERROR')
    expect(candidate.mainSubmissions?.[1].pronunciationAssessmentStatus).toBe('PENDING')

    vi.mocked(officialExamService.getAuditEvidence).mockResolvedValue([candidate])

    render(
      <MemoryRouter>
        <AuditEvidencePage detailShiftId="shift-pen-1" />
      </MemoryRouter>,
    )

    expect(
      await screen.findByText(/Còn 2 từ cần kiểm tra\./i),
    ).toBeInTheDocument()
    expect(screen.getByText('2 từ cần kiểm tra')).toBeInTheDocument()
  })

  it('allows playback but blocks scoring and locking during the submission grace period', async () => {
    vi.mocked(officialExamService.getShifts).mockResolvedValue([{
      id: 'grace', shiftName: 'PEN401', status: 'in_progress',
      startTime: new Date(Date.now() - 3600000).toISOString(),
      endTime: new Date(Date.now() - 30000).toISOString(),
    } as Awaited<ReturnType<typeof officialExamService.getShifts>>[number]])
    vi.mocked(officialExamService.getAuditEvidence).mockResolvedValue([normalizeAuditEvidence({
      ticketId: 'grace-ticket', studentCode: 'SE180123', fullName: 'Sinh viên PEN401', seatNumber: 1,
      status: 'AI_GRADED', ticketTotalAiScore: 10,
      mainSubmissions: [{
        submissionId: 'word', examQuestionId: 'q', orderIndex: 1, questionItemId: 'item',
        questionItemOrderIndex: 1, questionItemPrompt: 'customs', transcriptWhisper: 'customs',
        archetypeCode: 'ORAL_CLOZE_READ_ALOUD', answerStatus: 'RECORDED',
        aiScore: 10, maxPoints: 1, effectiveMaxPoints: 1, requiresPronunciationReview: true,
      }],
    })])
    render(<MemoryRouter><AuditEvidencePage detailShiftId="grace" /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: /Xem bài/i }))
    expect(await screen.findByText(/Chỉ có thể chấm và chốt điểm/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Nhận dạng: customs/ })).toBeEnabled()
    expect(screen.queryByRole('button', { name: /Chấm điểm customs/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Lưu xác nhận hậu kiểm' })).toBeDisabled()
  })

  it('preserves confirmation notice across reloadKey refreshes on the same shift and clears it when shift changes', async () => {
    const candidate = normalizeAuditEvidence({
      ticketId: 't-toast-1',
      studentCode: 'SE180999',
      fullName: 'Trần Văn Toast',
      seatNumber: 1,
      status: 'AI_GRADED',
      ticketTotalAiScore: 7.0,
      ticketTotalFinalScore: null,
      mainSubmissions: [
        {
          submissionId: 'sub-toast-1',
          examQuestionId: 'q-toast-1',
          orderIndex: 1,
          questionTitle: 'Câu 1',
          questionContent: 'Trình bày Clean Architecture',
          archetypeCode: 'ORAL_STANDARD',
          maxPoints: 10,
          aiScore: 7.0,
          finalScore: null,
          answerStatus: 'RECORDED',
          transcriptWhisper: 'Clean Architecture tách biệt tầng Domain.',
        },
      ],
    })

    vi.mocked(officialExamService.getAuditEvidence).mockResolvedValue([candidate])
    vi.mocked(officialExamService.overrideScore).mockResolvedValue({
      ticketId: 't-toast-1',
      submissionId: 'sub-toast-1',
      finalScore: 8.5,
      status: 'AUDITED',
    } as never)

    const { rerender } = render(
      <MemoryRouter>
        <AuditEvidencePage detailShiftId="shift-toast-1" />
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('tab', { name: /^Tất cả.*1/ }))
    fireEvent.click(await screen.findByRole('button', { name: /Xem bài/i }))
    fireEvent.click(await screen.findByRole('button', { name: /Chỉnh điểm/i }))

    const scoreInput = await screen.findByLabelText(/Điểm sau hậu kiểm/i)
    fireEvent.change(scoreInput, { target: { value: '8.5' } })
    const reasonInput = screen.getByLabelText(/Lý do điều chỉnh/i)
    fireEvent.change(reasonInput, { target: { value: 'Trả lời đầy đủ các tầng Clean Architecture.' } })
    fireEvent.click(screen.getByRole('button', { name: /Lưu điểm/i }))

    await waitFor(() => expect(officialExamService.overrideScore).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(officialExamService.getAuditEvidence).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(getToasts()).toContainEqual(
        expect.objectContaining({
          tone: 'success',
          message: 'Đã lưu điểm hậu kiểm và lý do giải trình.',
        }),
      ),
    )

    // Assert immediately after rerender so the toast timeout cannot mask a stale notice.
    rerender(
      <MemoryRouter>
        <AuditEvidencePage detailShiftId="shift-toast-2" />
      </MemoryRouter>,
    )
    expect(getToasts()).not.toContainEqual(
      expect.objectContaining({ message: 'Đã lưu điểm hậu kiểm và lý do giải trình.' }),
    )
    await waitFor(() =>
      expect(officialExamService.getAuditEvidence).toHaveBeenCalledWith('shift-toast-2'),
    )
  })

  it('does not expose whole-ticket override on the MISSING tab when ticket also has a RECORDED submission, and allows it for 0-submission tickets', async () => {
    const mixedCandidate = normalizeAuditEvidence({
      ticketId: 't-mixed-1',
      studentCode: 'SE180777',
      fullName: 'Lê Minh Hỗn Hợp',
      seatNumber: 1,
      status: 'AI_GRADED',
      isLocked: false,
      ticketTotalAiScore: 4.0,
      ticketTotalFinalScore: null,
      mainSubmissions: [
        {
          submissionId: 'sub-rec-1',
          examQuestionId: 'q-1',
          orderIndex: 1,
          questionTitle: 'Câu 1',
          questionContent: 'Giải thích SOLID.',
          archetypeCode: 'ORAL_STANDARD',
          maxPoints: 5,
          aiScore: 8.0,
          finalScore: null,
          confidenceScore: 0.55,
          answerStatus: 'RECORDED',
          transcriptWhisper: 'Single Responsibility Principle.',
        },
        {
          submissionId: 'missing:q-2',
          examQuestionId: 'q-2',
          orderIndex: 2,
          questionTitle: 'Câu 2',
          questionContent: 'Giải thích CQRS.',
          archetypeCode: 'ORAL_STANDARD',
          maxPoints: 5,
          aiScore: 0,
          finalScore: null,
          answerStatus: 'MISSING',
          transcriptWhisper: null,
        },
      ],
    })
    const zeroSubCandidate = normalizeAuditEvidence({
      ticketId: 't-empty-1',
      studentCode: 'SE180778',
      fullName: 'Phạm Trống Bài',
      seatNumber: 2,
      status: 'LOCKED',
      isLocked: false,
      ticketTotalAiScore: 0,
      ticketTotalFinalScore: null,
      mainSubmissions: [
        {
          submissionId: 'missing:q-1',
          examQuestionId: 'q-1',
          orderIndex: 1,
          questionTitle: 'Câu 1',
          questionContent: 'Giải thích SOLID.',
          archetypeCode: 'ORAL_STANDARD',
          maxPoints: 10,
          aiScore: 0,
          finalScore: null,
          answerStatus: 'MISSING',
          transcriptWhisper: null,
        },
      ],
    })

    vi.mocked(officialExamService.getAuditEvidence).mockResolvedValue([
      mixedCandidate,
      zeroSubCandidate,
    ])

    render(
      <MemoryRouter>
        <AuditEvidencePage detailShiftId="shift-mixed-1" />
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByText(/Lê Minh Hỗn Hợp/i))
    const missingTab = await screen.findByRole('tab', { name: /Câu 2/i })
    fireEvent.click(missingTab)

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /Chấm điểm toàn vé/i })).not.toBeInTheDocument(),
    )

    // Switch to the 0-submission ticket via next navigation
    fireEvent.click(screen.getByRole('button', { name: 'Mục tiếp theo' }))
    const wholeTicketButtons = await screen.findAllByRole('button', {
      name: /Chấm điểm toàn vé/i,
    })
    expect(wholeTicketButtons.length).toBeGreaterThan(0)
  })
})
