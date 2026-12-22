import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppealRegradeEvidenceDrawer } from '../AppealRegradeEvidenceDrawer'
import { appealsService } from '@/services/appeals.service'

vi.mock('@/services/appeals.service', () => ({
  appealsService: {
    getEvidence: vi.fn(),
  },
}))

describe('AppealRegradeEvidenceDrawer (Single-Ticket BOLA Evidence + Follow-ups)', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    cleanup()
    globalThis.fetch = originalFetch
  })

  it('loads single-ticket evidence via GET /appeals/:id/evidence and renders SHA-256, transcript, CoT, and followUpItems', async () => {
    vi.mocked(appealsService.getEvidence).mockResolvedValue({
      ticketId: 'ticket-1',
      studentCode: 'SE170001',
      fullName: 'Nguyễn Văn A',
      seatNumber: 4,
      status: 'PUBLISHED',
      audioR2Url: 'https://r2.example.com/04_SE170001.webm',
      audioHashSha256: 'a'.repeat(64),
      transcriptWhisper: 'Thí sinh trình bày chính xác về Dependency Inversion Principle.',
      aiScore: 6.5,
      confidenceScore: 0.82,
      isSuspicious: false,
      suspiciousReason: null,
      cotTrace: 'Ý chính đúng, cần kiểm tra thêm ví dụ thực tế ở lượt câu phụ.',
      finalScore: 7.0,
      isLocked: true,
      questionTitle: 'SOLID Principles',
      questionContent: 'Giải thích Dependency Inversion Principle trong Clean Architecture.',
      followUpItems: [
        {
          submissionId: 'sub-fu-1',
          followUpIndex: 1,
          followUpPrompt: 'Hãy nêu ví dụ cụ thể về interface repository trong tầng Application.',
          transcriptWhisper: 'Tầng Application định nghĩa IOrderRepository, Infrastructure cài đặt.',
          audioR2Url: 'https://r2.example.com/04_SE170001_Q01_FU1.webm',
          audioHashSha256: 'b'.repeat(64),
          aiScore: 8.5,
          finalScore: 8.5,
          cotTrace: 'Ví dụ chuẩn xác theo Clean Architecture.',
        },
      ],
    })

    const onClose = vi.fn()
    render(
      <AppealRegradeEvidenceDrawer
        appealId="appeal-1"
        studentCode="SE170001"
        studentName="Nguyễn Văn A"
        open
        onClose={onClose}
      />,
    )

    await waitFor(() => expect(appealsService.getEvidence).toHaveBeenCalledWith('appeal-1'))
    expect(
      await screen.findByText(/Thí sinh trình bày chính xác về Dependency Inversion Principle/),
    ).toBeInTheDocument()
    expect(screen.getAllByText('a'.repeat(64)).length).toBeGreaterThan(0)
    expect(screen.getByText(/Câu phụ #1/)).toBeInTheDocument()
    expect(
      screen.getByText(/Hãy nêu ví dụ cụ thể về interface repository trong tầng Application/),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Tầng Application định nghĩa IOrderRepository/),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Đóng ngăn bằng chứng' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('shows inline error with retry when loading single-ticket evidence fails', async () => {
    vi.mocked(appealsService.getEvidence).mockRejectedValueOnce({
      status: 403,
      detail: 'Bạn không có quyền xem bằng chứng của đơn phúc khảo này.',
    })

    render(<AppealRegradeEvidenceDrawer appealId="appeal-403" open onClose={vi.fn()} />)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Bạn không có quyền xem bằng chứng của đơn phúc khảo này.',
    )
    expect(screen.getByRole('button', { name: /Thử lại/ })).toBeInTheDocument()
  })

  it('syncs 2-way between Rubric criteria, Waveform timeline markers, and Transcript highlight', async () => {
    globalThis.fetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(new ArrayBuffer(8), { status: 200 }))

    vi.mocked(appealsService.getEvidence).mockResolvedValue({
      ticketId: 'ticket-sync-1',
      studentCode: 'SE180200',
      fullName: 'Trần Phúc Khảo',
      seatNumber: 6,
      status: 'PUBLISHED',
      audioR2Url: 'https://r2.example.com/06_SE180200.webm',
      audioHashSha256: 'c'.repeat(64),
      transcriptWhisper:
        'Tầng Domain hoàn toàn độc lập với EF Core. Sau đó tầng Infrastructure triển khai DbContext.',
      aiScore: 7.5,
      confidenceScore: 0.85,
      isSuspicious: false,
      suspiciousReason: null,
      cotTrace: 'Đủ ý chính.',
      finalScore: 7.5,
      isLocked: true,
      criterionDetails: [
        {
          criterionId: 'crit-dip',
          criterionName: 'Tách biệt tầng Domain',
          maxScore: 5,
          aiScore: 4.5,
          auditedScore: null,
          comment: 'Trình bày chính xác.',
        },
        {
          criterionId: 'crit-infra',
          criterionName: 'Cài đặt Infrastructure',
          maxScore: 5,
          aiScore: 3.0,
          auditedScore: null,
          comment: 'Nêu được DbContext.',
        },
      ],
      timelineMarkers: [
        {
          startSec: 4,
          endSec: 12,
          kind: 'RUBRIC_MATCH',
          label: 'Khớp tiêu chí: Tách biệt tầng Domain',
          criterionId: 'CRIT-DIP',
          criterionName: 'Tách biệt tầng Domain',
          severity: 'info',
          quote: 'Tầng Domain hoàn toàn độc lập với EF Core.',
        },
        {
          startSec: 18,
          endSec: 26,
          kind: 'RUBRIC_MATCH',
          label: 'Khớp tiêu chí: Cài đặt Infrastructure',
          criterionId: 'crit-infra',
          criterionName: 'Cài đặt Infrastructure',
          severity: 'info',
          quote: 'tầng Infrastructure triển khai DbContext.',
        },
      ],
    })

    const originalScrollIntoView = Element.prototype.scrollIntoView
    const scrollIntoViewSpy = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoViewSpy

    try {
      const { container } = render(
        <AppealRegradeEvidenceDrawer appealId="appeal-sync-1" open onClose={vi.fn()} />,
      )

      expect(await screen.findByText('Tách biệt tầng Domain')).toBeInTheDocument()

      const audio = container.querySelector('audio') as HTMLAudioElement
      Object.defineProperty(audio, 'duration', { configurable: true, value: 40 })
      const playSpy = vi.spyOn(audio, 'play').mockResolvedValue(undefined)
      fireEvent.loadedMetadata(audio)

      // Direction 1: Click Rubric jump button (00:04) with mixed-case criterionId -> jumps waveform, scrolls into view & highlights transcript
      fireEvent.click(screen.getByRole('button', { name: '00:04' }))
      await waitFor(() => expect(audio.currentTime).toBe(4))
      expect(screen.getByTestId('transcript-highlight')).toHaveTextContent(
        'Tầng Domain hoàn toàn độc lập với EF Core.',
      )
      expect(scrollIntoViewSpy).toHaveBeenCalledWith(expect.objectContaining({ block: 'nearest' }))

      // Direction 2: Click Waveform marker chip for second criterion (00:18) -> highlights Rubric row, scrolls row & transcript
      scrollIntoViewSpy.mockClear()
      const markerList = screen.getByRole('list', { name: 'Danh sách mốc bằng chứng thông minh' })
      fireEvent.click(
        within(markerList).getByRole('button', {
          name: /00:18.*Khớp tiêu chí: Cài đặt Infrastructure/i,
        }),
      )
      await waitFor(() => expect(audio.currentTime).toBe(18))
      const highlightMark = screen.getByTestId('transcript-highlight')
      expect(highlightMark).toHaveTextContent('tầng Infrastructure triển khai DbContext.')
      const activeRow = container.querySelector('tr[data-active-criterion="true"]')
      expect(activeRow).toHaveTextContent('Cài đặt Infrastructure')
      expect(scrollIntoViewSpy).toHaveBeenCalledWith(expect.objectContaining({ block: 'nearest' }))

      // Direction 3: Click semantic button inside <mark data-testid="transcript-highlight"> -> seeks & plays active marker
      audio.currentTime = 0
      playSpy.mockClear()
      fireEvent.click(within(highlightMark).getByRole('button'))
      await waitFor(() => expect(audio.currentTime).toBe(18))
      expect(playSpy).toHaveBeenCalled()
    } finally {
      Element.prototype.scrollIntoView = originalScrollIntoView
    }
  })

  it('clears stale timelineSelection and transcript highlight when switching Q1 -> Q2 -> Q1 in drawer', async () => {
    globalThis.fetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(new ArrayBuffer(8), { status: 200 }))

    vi.mocked(appealsService.getEvidence).mockResolvedValue({
      ticketId: 'ticket-switch-q',
      studentCode: 'SE180201',
      fullName: 'Nguyễn Switch Tab',
      seatNumber: 7,
      status: 'PUBLISHED',
      audioR2Url: null,
      audioHashSha256: null,
      transcriptWhisper: null,
      aiScore: 7.0,
      confidenceScore: 0.85,
      isSuspicious: false,
      suspiciousReason: null,
      cotTrace: null,
      finalScore: 7.0,
      isLocked: true,
      mainSubmissions: [
        {
          submissionId: 'sub-q1',
          examQuestionId: 'eq-1',
          orderIndex: 1,
          questionTitle: 'Câu 1',
          questionContent: 'Nội dung 1',
          questionImageUrl: null,
          questionImageDescription: null,
          audioR2Url: 'https://r2.example.com/q1.webm',
          audioHashSha256: 'a'.repeat(64),
          transcriptWhisper: 'Đoạn nói về Entity trong Domain.',
          timestampsWhisper: null,
          aiScore: 7.0,
          confidenceScore: 0.85,
          isSuspicious: false,
          suspiciousReason: null,
          finalScore: 7.0,
          cotTrace: 'Tốt.',
          sectionId: 'sec-1',
          sectionOrderIndex: 1,
          sectionTitle: 'Phần 1',
          questionTypeName: 'Vấn đáp chuẩn',
          maxPoints: 5,
          weightedAiScore: 3.5,
          weightedFinalScore: 3.5,
          timelineMarkers: [
            {
              startSec: 4,
              endSec: 10,
              kind: 'RUBRIC_MATCH',
              label: 'Khớp tiêu chí: Entity',
              criterionId: 'crit-q1',
              criterionName: 'Entity',
              severity: 'info',
              quote: 'Entity trong Domain.',
            },
          ],
        },
        {
          submissionId: 'sub-q2',
          examQuestionId: 'eq-2',
          orderIndex: 2,
          questionTitle: 'Câu 2',
          questionContent: 'Nội dung 2',
          questionImageUrl: null,
          questionImageDescription: null,
          audioR2Url: 'https://r2.example.com/q2.webm',
          audioHashSha256: 'b'.repeat(64),
          transcriptWhisper: 'Đoạn nói câu 2.',
          timestampsWhisper: null,
          aiScore: 7.0,
          confidenceScore: 0.85,
          isSuspicious: false,
          suspiciousReason: null,
          finalScore: 7.0,
          cotTrace: 'Ổn.',
          sectionId: 'sec-2',
          sectionOrderIndex: 2,
          sectionTitle: 'Phần 2',
          questionTypeName: 'Vấn đáp chuẩn',
          maxPoints: 5,
          weightedAiScore: 3.5,
          weightedFinalScore: 3.5,
          timelineMarkers: [],
        },
      ],
    })

    render(
      <AppealRegradeEvidenceDrawer appealId="appeal-switch-q" open onClose={vi.fn()} />,
    )

    const markerList = await screen.findByRole('list', {
      name: 'Danh sách mốc bằng chứng thông minh',
    })
    fireEvent.click(
      within(markerList).getByRole('button', { name: /00:04.*Khớp tiêu chí: Entity/i }),
    )
    expect(screen.getByTestId('active-timeline-marker-detail')).toBeInTheDocument()
    expect(screen.getByTestId('transcript-highlight')).toHaveTextContent('Entity trong Domain.')

    // Switch Q1 -> Q2 -> Q1
    fireEvent.click(screen.getByRole('tab', { name: /Câu 2/i }))
    expect(screen.getByText('Đoạn nói câu 2.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: /Câu 1/i }))

    expect(screen.queryByTestId('active-timeline-marker-detail')).not.toBeInTheDocument()
    expect(screen.queryByTestId('transcript-highlight')).not.toBeInTheDocument()
  })

  it('renders PronunciationAssessmentCard on follow-up items with click-to-seek wired to follow-up audio', async () => {
    globalThis.fetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(new ArrayBuffer(8), { status: 200 }))

    vi.mocked(appealsService.getEvidence).mockResolvedValue({
      ticketId: 'ticket-fu-pron',
      studentCode: 'ENT180001',
      fullName: 'Lê Thị B',
      seatNumber: 3,
      status: 'PUBLISHED',
      audioR2Url: 'https://r2.example.com/main.webm',
      audioHashSha256: 'd'.repeat(64),
      transcriptWhisper: 'Main response',
      aiScore: 7.5,
      confidenceScore: 0.9,
      isSuspicious: false,
      suspiciousReason: null,
      cotTrace: 'Main OK.',
      finalScore: 7.5,
      isLocked: true,
      followUpItems: [
        {
          submissionId: 'sub-fu-pron-1',
          followUpIndex: 1,
          followUpPrompt: 'Can you elaborate on sustainable cities?',
          transcriptWhisper: 'Cities need green parks.',
          audioR2Url: 'https://r2.example.com/fu1.webm',
          audioHashSha256: 'e'.repeat(64),
          aiScore: 7.0,
          finalScore: 7.0,
          cotTrace: 'Good elaboration.',
          pronunciationAssessment: {
            provider: 'azure_speech',
            assessmentMode: 'UNSCRIPTED',
            locale: 'en-US',
            accuracyScore: 75,
            fluencyScore: 80,
            prosodyScore: 78,
            completenessScore: null,
            pronunciationScore: 77.5,
            speechRateWpm: 112,
            pauseCount: 1,
            mispronouncedWordCount: 0,
            omissionCount: 0,
            assessedAt: '2026-12-17T08:00:00Z',
            words: [
              {
                word: 'parks',
                offsetMs: 3200,
                durationMs: 400,
                accuracyScore: 72,
                errorType: 'None',
                phonemeIssues: [{ phoneme: 's', accuracyScore: 30 }],
                suspectedMissingEnding: true,
              },
            ],
          },
        },
      ],
    })

    render(<AppealRegradeEvidenceDrawer appealId="appeal-fu-pron" open onClose={vi.fn()} />)

    const wordBtn = await screen.findByRole('button', { name: /parks/i })
    expect(wordBtn.textContent).toContain('-s/-ed?')
    const playSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockResolvedValue(undefined)
    try {
      fireEvent.click(wordBtn)
      await waitFor(() => expect(playSpy).toHaveBeenCalled())
    } finally {
      playSpy.mockRestore()
    }
  })

  it('renders PronunciationAssessmentPanel status notices when Azure assessment is unavailable or pending', async () => {
    globalThis.fetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(new ArrayBuffer(8), { status: 200 }))

    vi.mocked(appealsService.getEvidence).mockResolvedValue({
      ticketId: 'ticket-pa-status',
      studentCode: 'PEN190001',
      fullName: 'Trần Văn C',
      seatNumber: 5,
      status: 'PUBLISHED',
      audioR2Url: 'https://r2.example.com/main-pen.webm',
      audioHashSha256: 'f'.repeat(64),
      transcriptWhisper: 'Main PEN speaking response',
      aiScore: 7.0,
      confidenceScore: 0.85,
      isSuspicious: false,
      suspiciousReason: null,
      cotTrace: 'OK.',
      finalScore: 7.0,
      isLocked: true,
      pronunciationAssessment: null,
      pronunciationAssessmentStatus: 'SERVICE_ERROR',
      followUpItems: [
        {
          submissionId: 'sub-fu-pending',
          followUpIndex: 1,
          followUpPrompt: 'Follow-up prompt',
          transcriptWhisper: 'Follow-up answer',
          audioR2Url: 'https://r2.example.com/fu-pen.webm',
          audioHashSha256: 'a'.repeat(64),
          aiScore: 7.0,
          finalScore: 7.0,
          cotTrace: 'OK.',
          pronunciationAssessment: null,
          pronunciationAssessmentStatus: 'PENDING',
        },
      ],
    })

    render(<AppealRegradeEvidenceDrawer appealId="appeal-pa-status" open onClose={vi.fn()} />)

    expect(await screen.findByText(/Chưa có kết quả chấm phát âm/i)).toBeInTheDocument()
    expect(screen.getByText(/Azure đang chấm phát âm/i)).toBeInTheDocument()
  })

  it('passes resolved maxWordPoints to PronunciationAssessmentPanel, hides NOT_ENABLED and MISSING panels, and avoids double-fetch on error', async () => {
    vi.mocked(appealsService.getEvidence).mockRejectedValueOnce({
      status: 500,
      detail: 'Máy chủ đang bận.',
    })

    const { rerender } = render(
      <AppealRegradeEvidenceDrawer appealId="appeal-err-once" open onClose={vi.fn()} />,
    )

    expect(await screen.findByRole('alert')).toHaveTextContent('Máy chủ đang bận.')
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(appealsService.getEvidence).toHaveBeenCalledTimes(1)

    vi.mocked(appealsService.getEvidence).mockResolvedValueOnce({
      ticketId: 'ticket-pen-scale',
      studentCode: 'PEN190010',
      fullName: 'Phạm Minh D',
      seatNumber: 2,
      status: 'PUBLISHED',
      audioR2Url: null,
      audioHashSha256: null,
      transcriptWhisper: null,
      aiScore: 7.0,
      confidenceScore: 0.9,
      isSuspicious: false,
      suspiciousReason: null,
      cotTrace: null,
      finalScore: 7.0,
      isLocked: true,
      mainSubmissions: [
        {
          submissionId: 'sub-w1',
          examQuestionId: 'eq-p1',
          questionItemId: 'item-1',
          questionItemOrderIndex: 1,
          orderIndex: 1,
          questionTitle: 'Part 1',
          questionContent: 'Read words',
          questionImageUrl: null,
          questionImageDescription: null,
          audioR2Url: 'https://r2.example.com/w1.webm',
          audioHashSha256: '1'.repeat(64),
          transcriptWhisper: 'cities',
          timestampsWhisper: null,
          aiScore: 8.0,
          confidenceScore: 0.9,
          isSuspicious: false,
          suspiciousReason: null,
          finalScore: 8.0,
          cotTrace: 'OK',
          sectionId: 'sec-p1',
          sectionOrderIndex: 1,
          sectionTitle: 'Phần 1',
          questionTypeName: 'Đọc từ',
          maxPoints: 2.0,
          questionItemWeight: 1,
          weightedAiScore: 0.32,
          weightedFinalScore: 0.32,
          pronunciationAssessmentStatus: 'AVAILABLE',
          pronunciationAssessment: {
            provider: 'azure_speech',
            assessmentMode: 'SCRIPTED',
            locale: 'en-US',
            accuracyScore: 71,
            fluencyScore: 80,
            prosodyScore: 76,
            completenessScore: 100,
            pronunciationScore: 75,
            speechRateWpm: 110,
            pauseCount: 0,
            mispronouncedWordCount: 0,
            omissionCount: 0,
            assessedAt: '2026-12-19T08:00:00Z',
            words: [
              {
                word: 'green',
                offsetMs: 400,
                durationMs: 300,
                accuracyScore: 92,
                errorType: 'None',
                phonemeIssues: [],
                suspectedMissingEnding: false,
              },
              {
                word: 'cities',
                offsetMs: 900,
                durationMs: 350,
                accuracyScore: 71,
                errorType: 'None',
                phonemeIssues: [{ phoneme: 'z', accuracyScore: 25 }],
                suspectedMissingEnding: true,
              },
            ],
          },
        },
        ...Array.from({ length: 4 }, (_, idx) => ({
          submissionId: `sub-w${idx + 2}`,
          examQuestionId: 'eq-p1',
          questionItemId: `item-${idx + 2}`,
          questionItemOrderIndex: idx + 2,
          orderIndex: 1,
          questionTitle: 'Part 1',
          questionContent: 'Read words',
          questionImageUrl: null,
          questionImageDescription: null,
          audioR2Url: idx === 0 ? null : `https://r2.example.com/w${idx + 2}.webm`,
          audioHashSha256: null,
          transcriptWhisper: null,
          timestampsWhisper: null,
          aiScore: 0,
          confidenceScore: null,
          isSuspicious: false,
          suspiciousReason: null,
          finalScore: 0,
          cotTrace: null,
          sectionId: 'sec-p1',
          sectionOrderIndex: 1,
          sectionTitle: 'Phần 1',
          questionTypeName: 'Đọc từ',
          maxPoints: 2.0,
          questionItemWeight: 1,
          weightedAiScore: 0,
          weightedFinalScore: 0,
          answerStatus: idx === 0 ? ('MISSING' as const) : ('RECORDED' as const),
          pronunciationAssessmentStatus: idx === 0 ? ('SERVICE_ERROR' as const) : ('NOT_ENABLED' as const),
          pronunciationAssessment: null,
        })),
      ],
      followUpItems: [
        {
          submissionId: 'fu-not-enabled',
          parentSubmissionId: 'sub-w1',
          examQuestionId: 'eq-p1',
          followUpIndex: 1,
          followUpPrompt: 'Follow up',
          transcriptWhisper: 'Answer',
          audioR2Url: null,
          audioHashSha256: null,
          aiScore: 7.0,
          finalScore: 7.0,
          cotTrace: 'OK',
          pronunciationAssessment: null,
          pronunciationAssessmentStatus: 'NOT_ENABLED',
        },
      ],
    })

    rerender(<AppealRegradeEvidenceDrawer appealId="appeal-pen-scale" open onClose={vi.fn()} />)

    const greenBtn = await screen.findByRole('button', { name: /green/i })
    expect(greenBtn.textContent).toContain('0.40đ')
    const citiesBtn = screen.getByRole('button', { name: /cities/i })
    expect(citiesBtn.textContent).toContain('0.20đ')
    expect(screen.queryByText(/Chưa bật chấm phát âm tự động/i)).not.toBeInTheDocument()

    // Switch to MISSING item -> pronunciation panel must not render even if status is SERVICE_ERROR
    fireEvent.click(screen.getByRole('tab', { name: /Ý 2/i }))
    expect(screen.queryByText(/Chưa có kết quả chấm phát âm/i)).not.toBeInTheDocument()

    // Switch to NOT_ENABLED recorded item -> banner must remain hidden
    fireEvent.click(screen.getByRole('tab', { name: /Ý 3/i }))
    expect(screen.queryByText(/Chưa bật chấm phát âm tự động/i)).not.toBeInTheDocument()
  })
})
