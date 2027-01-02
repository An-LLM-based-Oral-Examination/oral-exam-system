import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuditEvidencePage } from '@/pages/lecturer/AuditEvidencePage'
import { useAuth } from '@/hooks/useAuth'
import { HighlightedTranscript } from '@/components/audio/HighlightedTranscript'
import { buildRubricMarkerLookup, isEditableKeyboardTarget } from '@/lib/evidenceTimeline'
import { officialExamService, normalizeAuditEvidence } from '@/services/officialExam.service'
import type { AuthContextType } from '@/context/auth-context'
import type { AuditEvidenceItem } from '@/types/officialExam.types'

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
      lockTicket: vi.fn(),
      finalizeShiftGrading: vi.fn(),
    },
  }
})

function buildInstructorAuth(): AuthContextType {
  return {
    user: {
      id: '33333333-3333-4333-8333-333333333333',
      email: 'gv.timeline@fpt.edu.vn',
      fullName: 'Giảng viên Hậu kiểm',
      role: 'Instructor',
    },
    token: 'token-timeline',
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

describe('AuditEvidencePage Smart Evidence Timeline 2-way sync (Phase 2)', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(useAuth).mockReturnValue(buildInstructorAuth())
    vi.mocked(officialExamService.getShifts).mockResolvedValue([])
    globalThis.fetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(new ArrayBuffer(8), { status: 200 }))
  })

  afterEach(() => {
    cleanup()
    globalThis.fetch = originalFetch
  })

  it('updates the edited question as soon as saving succeeds without confirming the paper', async () => {
    const paper = normalizeAuditEvidence({
      ticketId: 't1', studentCode: 'SE123', fullName: 'Sinh viên', seatNumber: 1, status: 'AI_GRADED',
      ticketTotalAiScore: 8, ticketTotalFinalScore: 8,
      mainSubmissions: [1, 2].map(n => ({
        submissionId: 'sub-' + n, examQuestionId: 'q-' + n, orderIndex: n, questionContent: 'Đề ' + n,
        maxPoints: 2, aiScore: 8, finalScore: 8, weightedAiScore: 1.6, weightedFinalScore: 1.6,
        confidenceScore: 0.9, transcriptWhisper: 'Bài làm',
      })),
    })
    let finishRefresh!: (rows: AuditEvidenceItem[]) => void
    vi.mocked(officialExamService.getAuditEvidence).mockResolvedValueOnce([paper])
      .mockReturnValueOnce(new Promise(resolve => { finishRefresh = resolve }))
    vi.mocked(officialExamService.overrideScore).mockResolvedValueOnce({ auditedScore: 8.2 } as Awaited<ReturnType<typeof officialExamService.overrideScore>>)
    render(<MemoryRouter><AuditEvidencePage detailShiftId="shift-1" /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('tab', { name: /^Tất cả.*1/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Xem bài' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Chỉnh điểm' }))
    fireEvent.change(await screen.findByLabelText('Điểm sau hậu kiểm'), { target: { value: '1.8' } })
    fireEvent.change(screen.getByLabelText(/Lý do điều chỉnh/), { target: { value: 'Đã đối chiếu bản ghi âm' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu điểm' }))
    expect(await screen.findByText(/^Đã chỉnh ·/)).toHaveClass('sr-only')
    expect(screen.getByText(/^Đã chỉnh ·/).parentElement).toHaveTextContent('1.80 / 2.00 đ')
    expect(officialExamService.overrideScore).toHaveBeenCalledWith('t1', expect.objectContaining({ submissionId: 'sub-1', auditedScore: 9 }))
    await waitFor(() => expect(officialExamService.getAuditEvidence).toHaveBeenCalledTimes(2))
    finishRefresh([{ ...paper, overrideReason: 'Đã đối chiếu bản ghi âm',
      mainSubmissions: paper.mainSubmissions?.map((sub, i) => i === 0 ? { ...sub, finalScore: 9, weightedFinalScore: 1.8 } : sub) }])
    const note = await screen.findByText(/Đã đối chiếu bản ghi âm/)
    expect(note.closest('footer')).toHaveTextContent('Ghi chú gần nhất của cả bài')
    expect(screen.getAllByText(/Đã đối chiếu bản ghi âm/)).toHaveLength(1)
    fireEvent.click(screen.getByRole('tab', { name: /Câu 2/ }))
    expect(screen.getByText(/^Điểm AI ·/)).toHaveClass('sr-only')
    expect(screen.getByText(/^Điểm AI ·/).parentElement).toHaveTextContent('1.60 / 2.00 đ')
    expect(note).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: /Câu 1/ }))
    expect(screen.getByText(/^Đã chỉnh ·/)).toHaveClass('sr-only')
    expect(screen.getByText(/^Đã chỉnh ·/).parentElement).toHaveTextContent('1.80 / 2.00 đ')
    expect(officialExamService.lockTicket).not.toHaveBeenCalled()
  })

  it('keeps the one-ticket shift pending until the examiner explicitly confirms the handoff', async () => {
    const shift = {
      id: 's1', sessionId: 'session', status: 'completed', roomLab: 'Lab 412', shiftName: 'IMG392',
      startTime: '2026-12-15T07:31:00Z', endTime: '2026-12-15T08:16:00Z', examinerUserId: null,
      proctorUserId: null, examinerName: null, proctorName: null, gradingFinalizedAt: null,
    }
    const finalizedAt = '2026-12-15T17:04:00Z'
    vi.mocked(officialExamService.getShifts).mockResolvedValue([shift])
    vi.mocked(officialExamService.getAuditEvidence).mockResolvedValue([normalizeAuditEvidence({
      ticketId: 'ticket', submissionId: 'answer', studentCode: 'GAP201', fullName: 'Sinh viên', seatNumber: 1,
      status: 'LOCKED', isLocked: true, isManuallyReviewed: true, aiScore: 5.6, finalScore: 6,
    })])
    vi.mocked(officialExamService.finalizeShiftGrading).mockImplementationOnce(async () => {
      vi.mocked(officialExamService.getShifts).mockResolvedValue([{ ...shift, gradingFinalizedAt: finalizedAt }])
      return { shiftId: shift.id, finalizedAt, alreadyFinalizedCount: 1, finalizedCount: 0, totalTickets: 1, message: 'Đã hoàn tất' }
    })
    render(<MemoryRouter><AuditEvidencePage detailShiftId={shift.id} /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('tab', { name: /^Tất cả.*1/ }))
    expect(await screen.findByText('Chờ hoàn tất')).toBeInTheDocument()
    expect(officialExamService.finalizeShiftGrading).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Hoàn tất & Khóa sổ toàn ca' }))
    const modal = await screen.findByRole('alertdialog')
    fireEvent.click(within(modal).getByRole('button', { name: 'Hoàn tất & Khóa sổ toàn ca' }))
    expect(await screen.findByText('Đã hoàn tất hậu kiểm')).toBeInTheDocument()
    expect(officialExamService.finalizeShiftGrading).toHaveBeenCalledExactlyOnceWith(shift.id)
    expect(screen.queryByRole('button', { name: 'Hoàn tất & Khóa sổ toàn ca' })).toBeNull()
  })

  it('normalizes timelineMarkers safely and drops invalid entries', () => {
    const normalized = normalizeAuditEvidence({
      ticketId: 't-1',
      studentCode: 'SE180999',
      fullName: 'SV Test',
      seatNumber: 2,
      status: 'AI_GRADED',
      timelineMarkers: [
        {
          startSec: 3.5,
          endSec: 12.2,
          kind: 'RUBRIC_MATCH',
          label: 'Khớp tiêu chí: Kiến trúc',
          criterionId: 'c-1',
          criterionName: 'Kiến trúc',
          quote: 'Domain không phụ thuộc Infrastructure',
        },
        {
          startSec: -5,
          endSec: 2,
          kind: 'ANTI_CHEAT',
          label: 'Invalid negative start',
        },
        {
          startSec: 10,
          endSec: 12,
          kind: 'UNKNOWN_KIND',
          label: 'Unknown',
        },
      ],
    })

    expect(normalized.timelineMarkers).toHaveLength(1)
    expect(normalized.timelineMarkers?.[0]).toMatchObject({
      startSec: 3.5,
      endSec: 12.2,
      kind: 'RUBRIC_MATCH',
      criterionId: 'c-1',
    })
  })

  it('syncs 2-way between Rubric criteria, real WaveformPlayer, and HighlightedTranscript on AuditEvidencePage', async () => {
    const evidenceItem: AuditEvidenceItem = {
      ticketId: 'ticket-p2-1',
      studentCode: 'SE180300',
      fullName: 'Lê Thanh Hậu Kiểm',
      seatNumber: 7,
      status: 'AI_GRADED',
      audioR2Url: 'https://r2.example.com/07_SE180300.webm',
      audioHashSha256: 'd'.repeat(64),
      transcriptWhisper:
        'BoundedChannel giới hạn 1000 slots giúp bảo vệ RAM. Khi AI quá tải, Polly Retry thử lại 3 lần.',
      aiScore: 8.0,
      confidenceScore: 0.89,
      isSuspicious: false,
      suspiciousReason: null,
      cotTrace: 'Trình bày chính xác cả BoundedChannel và Polly Retry.',
      finalScore: 8.0,
      isLocked: false,
      mainSubmissions: [
        {
          submissionId: 'sub-p2-1',
          examQuestionId: 'q-p2-1',
          orderIndex: 1,
          questionTitle: 'Phòng thủ Zero Data Loss',
          questionContent: 'Trình bày cơ chế BoundedChannel và Polly Retry.',
          questionImageUrl: null,
          questionImageDescription: null,
          audioR2Url: 'https://r2.example.com/07_SE180300.webm',
          audioHashSha256: 'd'.repeat(64),
          transcriptWhisper:
            'BoundedChannel giới hạn 1000 slots giúp bảo vệ RAM. Khi AI quá tải, Polly Retry thử lại 3 lần.',
          timestampsWhisper: null,
          aiScore: 8.0,
          confidenceScore: 0.89,
          isSuspicious: false,
          suspiciousReason: null,
          finalScore: 8.0,
          cotTrace: 'Trình bày chính xác cả BoundedChannel và Polly Retry.',
          sectionId: 'sec-1',
          sectionOrderIndex: 1,
          sectionTitle: 'Phần 1',
          questionTypeName: 'Vấn đáp chuẩn',
          maxPoints: 10,
          weightedAiScore: 8.0,
          weightedFinalScore: 8.0,
          criterionDetails: [
            {
              criterionId: 'crit-channel',
              criterionName: 'BoundedChannel',
              maxScore: 5,
              aiScore: 4.0,
              auditedScore: null,
              comment: 'Đúng thông số 1000 slots.',
            },
            {
              criterionId: 'crit-polly',
              criterionName: 'Polly Retry',
              maxScore: 5,
              aiScore: 4.0,
              auditedScore: null,
              comment: 'Đúng cơ chế retry 3 lần.',
            },
          ],
          timelineMarkers: [
            {
              startSec: 2,
              endSec: 11,
              kind: 'RUBRIC_MATCH',
              label: 'Khớp tiêu chí: BoundedChannel',
              criterionId: 'crit-channel',
              criterionName: 'BoundedChannel',
              severity: 'info',
              quote: 'BoundedChannel giới hạn 1000 slots giúp bảo vệ RAM.',
            },
            {
              startSec: 14,
              endSec: 24,
              kind: 'RUBRIC_MATCH',
              label: 'Khớp tiêu chí: Polly Retry',
              criterionId: 'crit-polly',
              criterionName: 'Polly Retry',
              severity: 'info',
              quote: 'Polly Retry thử lại 3 lần.',
            },
            {
              startSec: 26,
              endSec: 28,
              kind: 'ANTI_CHEAT',
              label: 'Rời khỏi cửa sổ thi',
              severity: 'high',
              eventType: 'WINDOW_BLUR',
            },
          ],
        },
      ],
    }

    vi.mocked(officialExamService.getAuditEvidence).mockResolvedValue([evidenceItem])

    const { container } = render(
      <MemoryRouter initialEntries={['/lecturer/audit?shiftId=shift-p2-1']}>
        <Routes>
          <Route path="/lecturer/audit" element={<AuditEvidencePage />} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('tab', { name: /^Tất cả.*1/ }))
    expect(
      await screen.findByRole('heading', { name: 'Lê Thanh Hậu Kiểm' }),
    ).toBeInTheDocument()

    const audio = container.querySelector('audio') as HTMLAudioElement
    expect(audio).not.toBeNull()
    Object.defineProperty(audio, 'duration', { configurable: true, value: 45 })
    vi.spyOn(audio, 'play').mockResolvedValue(undefined)
    fireEvent.loadedMetadata(audio)

    // Direction 1: Click Rubric criterion jump button (00:14) -> seeks waveform & highlights transcript
    fireEvent.click(screen.getByRole('button', { name: /Nghe từ mốc gợi ý 00:14/ }))
    await waitFor(() => expect(audio.currentTime).toBe(14))
    expect(screen.getByTestId('transcript-highlight')).toHaveTextContent(
      'Polly Retry thử lại 3 lần.',
    )

    // Direction 2: Click first Waveform marker chip (00:02) -> activates BoundedChannel row & highlights transcript
    const markerList = screen.getByRole('list', { name: 'Danh sách mốc bằng chứng thông minh' })
    fireEvent.click(
      within(markerList).getByRole('button', {
        name: /00:02.*Khớp tiêu chí: BoundedChannel/i,
      }),
    )
    await waitFor(() => expect(audio.currentTime).toBe(2))
    expect(screen.getByTestId('transcript-highlight')).toHaveTextContent(
      'BoundedChannel giới hạn 1000 slots giúp bảo vệ RAM.',
    )
    expect(container.querySelector('tr[data-active-criterion="true"]')).toHaveTextContent(
      'BoundedChannel',
    )

    // Next anomaly jump -> jumps directly to ANTI_CHEAT marker at 26s
    fireEvent.click(screen.getByRole('button', { name: /Mốc bất thường tiếp theo \(1\)/i }))
    await waitFor(() => expect(audio.currentTime).toBe(26))
    expect(screen.getByTestId('active-timeline-marker-detail')).toHaveTextContent(
      'Rời khỏi cửa sổ thi',
    )
  })

  it('supports case-insensitive criterionId lookup, transcript click-to-seek, and safe scrollIntoView sync on AuditEvidencePage', async () => {
    const lookup = buildRubricMarkerLookup([
      {
        startSec: 4,
        endSec: 9,
        kind: 'RUBRIC_MATCH',
        label: 'Khớp tiêu chí',
        criterionId: '  CRIT-CASE-1  ',
        criterionName: 'Kiến trúc',
      },
    ])
    expect(lookup.byId.get('crit-case-1')).toBe(0)

    const svgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    const ceHost = document.createElement('div')
    ceHost.setAttribute('contenteditable', 'true')
    ceHost.appendChild(svgEl)
    expect(isEditableKeyboardTarget(svgEl, false)).toBe(true)

    const evidenceItem: AuditEvidenceItem = {
      ticketId: 'ticket-p2-scroll',
      studentCode: 'SE180301',
      fullName: 'Nguyễn Văn Đồng Bộ',
      seatNumber: 8,
      status: 'AI_GRADED',
      audioR2Url: 'https://r2.example.com/08_SE180301.webm',
      audioHashSha256: 'e'.repeat(64),
      transcriptWhisper: 'Clean Architecture tách tầng Domain độc lập hoàn toàn.',
      aiScore: 8.5,
      confidenceScore: 0.91,
      isSuspicious: false,
      suspiciousReason: null,
      cotTrace: 'Đủ ý.',
      finalScore: 8.5,
      isLocked: false,
      criterionDetails: [
        {
          criterionId: 'CRIT-ARCH-UPPER',
          criterionName: 'Clean Architecture',
          maxScore: 10,
          aiScore: 8.5,
          auditedScore: null,
          comment: 'Chuẩn.',
        },
      ],
      timelineMarkers: [
        {
          startSec: 6,
          endSec: 12,
          kind: 'RUBRIC_MATCH',
          label: 'Khớp tiêu chí: Clean Architecture',
          criterionId: 'crit-arch-upper',
          criterionName: 'Clean Architecture',
          severity: 'info',
          quote: 'Clean Architecture tách tầng Domain độc lập hoàn toàn.',
        },
      ],
    }

    vi.mocked(officialExamService.getAuditEvidence).mockResolvedValue([evidenceItem])
    const originalScrollIntoView = Element.prototype.scrollIntoView
    const scrollIntoViewSpy = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoViewSpy

    try {
      const { container } = render(
        <MemoryRouter initialEntries={['/lecturer/audit?shiftId=shift-p2-2']}>
          <Routes>
            <Route path="/lecturer/audit" element={<AuditEvidencePage />} />
          </Routes>
        </MemoryRouter>,
      )

      fireEvent.click(await screen.findByRole('tab', { name: /^Tất cả.*1/ }))
      expect(
        await screen.findByRole('heading', { name: 'Nguyễn Văn Đồng Bộ' }),
      ).toBeInTheDocument()

      const audio = container.querySelector('audio') as HTMLAudioElement
      Object.defineProperty(audio, 'duration', { configurable: true, value: 30 })
      const playSpy = vi.spyOn(audio, 'play').mockResolvedValue(undefined)
      fireEvent.loadedMetadata(audio)

      // Uppercase vs lowercase criterionId still renders 00:06 jump button and scrolls Waveform into view
      fireEvent.click(screen.getByRole('button', { name: /Nghe từ mốc gợi ý 00:06/ }))
      await waitFor(() => expect(audio.currentTime).toBe(6))
      expect(scrollIntoViewSpy).toHaveBeenCalledWith(expect.objectContaining({ block: 'nearest' }))

      // Clicking button inside <mark data-testid="transcript-highlight"> seeks & plays
      audio.currentTime = 0
      playSpy.mockClear()
      const mark = screen.getByTestId('transcript-highlight')
      fireEvent.click(within(mark).getByRole('button'))
      await waitFor(() => expect(audio.currentTime).toBe(6))
      expect(playSpy).toHaveBeenCalled()
    } finally {
      Element.prototype.scrollIntoView = originalScrollIntoView
    }
  })

  it('renders HighlightedTranscript as non-interactive <mark> when onHighlightClick is omitted', () => {
    render(
      <HighlightedTranscript
        transcript="Tầng Domain không phụ thuộc EF Core."
        emptyMessage="Trống"
        highlightQuote="Tầng Domain không phụ thuộc EF Core."
      />,
    )
    const mark = screen.getByTestId('transcript-highlight')
    expect(mark).toHaveTextContent('Tầng Domain không phụ thuộc EF Core.')
    expect(within(mark).queryByRole('button')).toBeNull()
  })

  it('clears stale timelineSelection and transcript highlight when switching Student 1 -> Student 2 -> Student 1', async () => {
    const candidateOne: AuditEvidenceItem = {
      ticketId: 'ticket-s1',
      studentCode: 'SE180401',
      fullName: 'Sinh viên Một',
      seatNumber: 1,
      status: 'AI_GRADED',
      audioR2Url: 'https://r2.example.com/01_SE180401.webm',
      audioHashSha256: 'a'.repeat(64),
      transcriptWhisper: 'Trình bày chuẩn về Repository Pattern trong Application.',
      aiScore: 6.5,
      confidenceScore: 0.65,
      isSuspicious: true,
      suspiciousReason: 'Độ tin cậy thấp.',
      cotTrace: 'Cần xem kỹ.',
      finalScore: 6.5,
      isLocked: false,
      timelineMarkers: [
        {
          startSec: 5,
          endSec: 12,
          kind: 'RUBRIC_MATCH',
          label: 'Khớp tiêu chí: Repository',
          criterionId: 'crit-repo',
          criterionName: 'Repository',
          severity: 'info',
          quote: 'Repository Pattern trong Application.',
        },
      ],
    }

    const candidateTwo: AuditEvidenceItem = {
      ticketId: 'ticket-s2',
      studentCode: 'SE180402',
      fullName: 'Sinh viên Hai',
      seatNumber: 2,
      status: 'AI_GRADED',
      audioR2Url: 'https://r2.example.com/02_SE180402.webm',
      audioHashSha256: 'b'.repeat(64),
      transcriptWhisper: 'Câu trả lời của thí sinh thứ hai.',
      aiScore: 6.0,
      confidenceScore: 0.6,
      isSuspicious: true,
      suspiciousReason: 'Độ tin cậy thấp.',
      cotTrace: 'Cần xem kỹ.',
      finalScore: 6.0,
      isLocked: false,
      timelineMarkers: [],
    }

    vi.mocked(officialExamService.getAuditEvidence).mockResolvedValue([candidateOne, candidateTwo])

    render(
      <MemoryRouter initialEntries={['/lecturer/audit?shiftId=shift-switch-1']}>
        <Routes>
          <Route path="/lecturer/audit" element={<AuditEvidencePage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByRole('heading', { name: 'Sinh viên Một' })).toBeInTheDocument()

    // Select marker on Student 1
    const markerList = screen.getByRole('list', { name: 'Danh sách mốc bằng chứng thông minh' })
    fireEvent.click(
      within(markerList).getByRole('button', {
        name: /00:05.*Khớp tiêu chí: Repository/i,
      }),
    )
    expect(screen.getByTestId('active-timeline-marker-detail')).toBeInTheDocument()
    expect(screen.getByTestId('transcript-highlight')).toHaveTextContent(
      'Repository Pattern trong Application.',
    )

    // Switch to Student 2 then back to Student 1 -> stale marker detail & transcript highlight must be cleared
    fireEvent.click(screen.getByRole('button', { name: /Sinh viên Hai/i }))
    expect(await screen.findByRole('heading', { name: 'Sinh viên Hai' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Sinh viên Một/i }))
    expect(await screen.findByRole('heading', { name: 'Sinh viên Một' })).toBeInTheDocument()
    expect(screen.queryByTestId('active-timeline-marker-detail')).not.toBeInTheDocument()
    expect(screen.queryByTestId('transcript-highlight')).not.toBeInTheDocument()
  })
})
