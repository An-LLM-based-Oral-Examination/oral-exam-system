import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { DualModelScoreCard, JudgeScoreSummary } from '../DualModelScoreCard'
import {
  parseDualModelGradingFromCotTrace,
  stripDualModelHeaderFromCotTrace,
} from '@/lib/dualModelGrading'
import { normalizeAuditEvidence } from '@/services/officialExam.service'
import type { DualModelGradingSummary } from '@/types/officialExam.types'

describe('DualModelScoreCard & dual-model helpers', () => {
  it('renders Gemini verification without assigning it to OpenAI in either drawer', () => {
    const trace = 'Nhận xét\n[GEMINI_PASS] Model=gemini-first Score=5.50\n[DUAL_PASS] Lượt 1: 5.50, Lượt 2: 6.00, Δ=0.50. Model=gemini-check'
    expect(stripDualModelHeaderFromCotTrace(trace)).toBe('Nhận xét')
    const summary = parseDualModelGradingFromCotTrace(trace)!
    const { rerender } = render(<JudgeScoreSummary summary={summary} maxPoints={3} />)
    expect(screen.queryByText(/gemini-first|gemini-check/)).toBeNull()
    expect(screen.getByText('Gemini · Lượt 1')).toBeVisible()
    expect(screen.getByText('Gemini · Lượt kiểm chứng')).toBeVisible()
    expect(screen.queryByText(/OpenAI/)).toBeNull()
    expect(screen.getByText(/Chênh lệch 0.50/)).toBeVisible()
    rerender(<DualModelScoreCard summary={summary} compact />)
    expect(screen.getByText(/Lượt kiểm chứng/)).toBeVisible()
    expect(screen.queryByText(/OpenAI/)).toBeNull()
  })

  it('supports old scores and a skipped verification without exposing technical markers', () => {
    const legacy = 'Feedback\r\n[DUAL_PASS] Lượt 1: 5,50, Lượt 2: 5,50, Δ=0,00.'
    const { rerender } = render(<DualModelScoreCard cotTrace={legacy} />)
    expect(screen.getAllByText('5.50 / 10')).toHaveLength(2)
    expect(stripDualModelHeaderFromCotTrace(legacy)).toBe('Feedback')
    const skipped = 'Feedback\n[DUAL_PASS_SKIPPED] Lỗi'
    rerender(<DualModelScoreCard cotTrace={skipped} />)
    expect(screen.getByText(/Không thể kiểm chứng/)).toBeVisible()
    expect(stripDualModelHeaderFromCotTrace(skipped)).toBe('Feedback')
  })

  afterEach(() => {
    cleanup()
  })

  it('renders both Gemini and OpenAI scores, weights, delta, weighted conversion, and expandable reasonings', () => {
    const summary: DualModelGradingSummary = {
      statusCode: 'COUNCIL_R1_AGREEMENT',
      judgeAModel: 'gemini-3.8-flash',
      judgeBModel: 'gpt-5-mini',
      judgeARound1Score: 7.5,
      judgeBRound1Score: 8.0,
      round1Delta: 0.5,
      hasRound2: false,
      judgeARound2Score: null,
      judgeBRound2Score: null,
      round2Delta: null,
      judgeAShift: null,
      judgeBShift: null,
      judgeAFinalScore: 7.5,
      judgeBFinalScore: 8.0,
      judgeAWeight: 0.55,
      judgeBWeight: 0.45,
      finalScore: 7.73,
      confidenceScore: 0.92,
      isDegradedSingleModel: false,
      judgeAReasoning: 'Gemini nhận xét: Trả lời đủ các trụ cột OOP.',
      judgeBReasoning: 'OpenAI nhận xét: Ví dụ thực tế mạch lạc.',
    }

    const view = render(<JudgeScoreSummary summary={{ ...summary, judgeAFinalScore: 8, judgeBFinalScore: null }} maxPoints={2.5} />)
    expect(screen.getByText('Gemini · 2.00 / 2.50 đ')).toBeVisible()
    expect(screen.getByText('OpenAI · —')).toBeVisible()
    const toggle = screen.getByRole('button', { name: 'Chi tiết' })
    fireEvent.click(screen.getByText('Gemini · 2.00 / 2.50 đ'))
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(screen.getByText('OpenAI · —'))
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText(/Chỉ có điểm của Gemini/)).toBeVisible()
    view.rerender(<JudgeScoreSummary summary={summary} maxPoints={2.5} />)
    expect(screen.getByText('Điểm AI tổng hợp · 1.93 / 2.50 đ')).toBeVisible()
    expect(screen.getByText(/Gemini đóng góp 55%, OpenAI đóng góp 45%/)).toBeVisible()
    expect(screen.queryByTestId('dual-model-score-card')).toBeNull()
    view.unmount()
    render(<DualModelScoreCard summary={summary} maxPoints={2.5} />)

    expect(screen.getByTestId('dual-model-score-card')).toBeInTheDocument()
    expect(screen.getByText('Đồng thuận Vòng 1')).toBeInTheDocument()
    expect(screen.getByText('gemini-3.8-flash')).toBeInTheDocument()
    expect(screen.getByText('gpt-5-mini')).toBeInTheDocument()
    expect(screen.getByText('7.50')).toBeInTheDocument()
    expect(screen.getByText('8.00')).toBeInTheDocument()
    expect(screen.getByText('Trọng số 55%')).toBeInTheDocument()
    expect(screen.getByText('Trọng số 45%')).toBeInTheDocument()
    expect(screen.getByText('Quy đổi: 1.88 / 2.50 đ')).toBeInTheDocument()
    expect(screen.getByText('Quy đổi: 2.00 / 2.50 đ')).toBeInTheDocument()
    expect(screen.getByText(/Lệch Δ = 0\.50 đ/)).toBeInTheDocument()

    // Reasonings collapsed by default
    expect(screen.queryByText(/Gemini nhận xét/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Xem lập luận 2 mô hình/i }))
    expect(screen.getByText(/Gemini nhận xét: Trả lời đủ các trụ cột OOP\./)).toBeInTheDocument()
    expect(screen.getByText(/OpenAI nhận xét: Ví dụ thực tế mạch lạc\./)).toBeInTheDocument()
  })

  it('renders Round 2 convergence with Round 1 to Round 2 shifts from raw cotTrace fallback', () => {
    const cotTrace =
      '[COUNCIL_R2_CONVERGED] JudgeA=gemini-3.8-flash, JudgeB=gpt-5-mini | ' +
      'R1(A=6.00, B=7.50, Δ1=1.50) | R2(A=6.75, B=7.00, Δ2=0.25, ShiftA=0.75, ShiftB=-0.50) | ' +
      'Weights(0.50/0.50), FinalScore=6.88, Confidence=0.86, IsSuspicious=False\n' +
      '[JudgeA] Điều chỉnh sau khi đối chiếu dẫn chứng.\n' +
      '[JudgeB] Giảm nhẹ phần ví dụ.'

    render(<DualModelScoreCard cotTrace={cotTrace} />)

    expect(screen.getByText('Hội tụ Vòng 2')).toBeInTheDocument()
    expect(screen.getByText('6.75')).toBeInTheDocument()
    expect(screen.getByText('7.00')).toBeInTheDocument()
    expect(screen.getByText(/Vòng 1: 6\.00 → Vòng 2: 6\.75 \(\+0\.75\)/)).toBeInTheDocument()
    expect(screen.getByText(/Vòng 1: 7\.50 → Vòng 2: 7\.00 \(-0\.50\)/)).toBeInTheDocument()
    expect(screen.getByText(/Lệch Δ = 0\.25 đ \(V1: 1\.50\)/)).toBeInTheDocument()
  })

  it('handles degraded single-model (Gemini down) cleanly and normalizes legacy weights', () => {
    const legacyTrace =
      '[DUAL_MODEL_DEGRADED_GEMINI_DOWN] JudgeA=UNAVAILABLE, JudgeB=gpt-5-mini | ' +
      'R1(A=N/A, B=7.50) | Weights(1.00/0.00), FinalScore=7.50, Confidence=0.68, IsSuspicious=True\n' +
      'OpenAI chấm dự phòng.'

    const parsed = parseDualModelGradingFromCotTrace(legacyTrace)
    expect(parsed).not.toBeNull()
    expect(parsed?.judgeAModel).toBeNull()
    expect(parsed?.judgeBModel).toBe('gpt-5-mini')
    expect(parsed?.judgeAWeight).toBe(0)
    expect(parsed?.judgeBWeight).toBe(1)

    render(<DualModelScoreCard cotTrace={legacyTrace} />)
    expect(screen.getByText(/Chấm dự phòng 1 mô hình \(Gemini gián đoạn\)/)).toBeInTheDocument()
    expect(screen.getByText('Không khả dụng ở lượt chấm này')).toBeInTheDocument()
    expect(screen.getByText('7.50')).toBeInTheDocument()
    expect(screen.getByText('Trọng số 100%')).toBeInTheDocument()
  })

  it('renders compact mode for follow-up items with expandable judge reasonings', () => {
    const cotTrace =
      '[COUNCIL_R1_AGREEMENT] JudgeA=gemini-3.8-flash, JudgeB=gpt-5-mini | ' +
      'R1(A=7.00, B=7.50, Δ1=0.50) | Weights(0.50/0.50), FinalScore=7.25, Confidence=0.88, IsSuspicious=False\n' +
      '[JudgeA] Câu phụ rõ ràng.\n[JudgeB] Có ví dụ đúng trọng tâm.'

    render(<DualModelScoreCard cotTrace={cotTrace} compact />)

    expect(screen.getByTestId('dual-model-score-card-compact')).toBeInTheDocument()
    expect(screen.getByText(/Gemini \(gemini-3\.8-flash\): 7\.00\/10/)).toBeInTheDocument()
    expect(screen.getByText(/OpenAI \(gpt-5-mini\): 7\.50\/10/)).toBeInTheDocument()
    expect(screen.getByText('Δ = 0.50')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Xem lập luận 2 mô hình/i }))
    expect(screen.getByText('Câu phụ rõ ràng.')).toBeInTheDocument()
    expect(screen.getByText('Có ví dụ đúng trọng tâm.')).toBeInTheDocument()
  })

  it('returns null for single-model or empty cotTrace and strips council headers cleanly', () => {
    const { container } = render(<DualModelScoreCard cotTrace="[CoT Grading] Đạt 8.5/10." />)
    expect(container.firstChild).toBeNull()

    const stripped = stripDualModelHeaderFromCotTrace(
      '[COUNCIL_R1_AGREEMENT] JudgeA=gemini-3.8-flash, JudgeB=gpt-5-mini | R1(A=8.00, B=8.00, Δ1=0.00) | Weights(0.50/0.50), FinalScore=8.00, Confidence=0.95, IsSuspicious=False\n[JudgeA] Chi tiết A\n[JudgeB] Chi tiết B',
    )
    expect(stripped).toBe('')
  })

  it('normalizes dualModelGrading via normalizeAuditEvidence on main, follow-up, and top-level', () => {
    const normalized = normalizeAuditEvidence({
      ticketId: 't-dual',
      studentCode: 'SE180001',
      fullName: 'Nguyen Van An',
      seatNumber: 1,
      status: 'AI_GRADED',
      aiScore: 8.25,
      finalScore: 8.25,
      dualModelGrading: {
        statusCode: 'COUNCIL_R1_AGREEMENT',
        judgeAModel: 'gemini-3.8-flash',
        judgeBModel: 'gpt-5-mini',
        judgeARound1Score: 8.0,
        judgeBRound1Score: 8.5,
        round1Delta: 0.5,
        hasRound2: false,
        judgeAFinalScore: 8.0,
        judgeBFinalScore: 8.5,
        judgeAWeight: 0.5,
        judgeBWeight: 0.5,
        finalScore: 8.25,
        confidenceScore: 0.91,
        isDegradedSingleModel: false,
      },
      mainSubmissions: [
        {
          submissionId: 'sub-1',
          examQuestionId: 'q-1',
          orderIndex: 1,
          aiScore: 8.25,
          finalScore: 8.25,
          dualModelGrading: {
            statusCode: 'COUNCIL_ESCALATED',
            judgeAModel: 'gemini-3.8-flash',
            judgeBModel: 'gpt-5-mini',
            judgeARound1Score: 4.5,
            judgeBRound1Score: 7.5,
            round1Delta: 3.0,
            hasRound2: false,
            judgeAFinalScore: 4.5,
            judgeBFinalScore: 7.5,
            judgeAWeight: 0.5,
            judgeBWeight: 0.5,
            finalScore: 6.0,
            confidenceScore: 0.55,
            isDegradedSingleModel: false,
          },
        },
      ],
      followUpItems: [
        {
          submissionId: 'fu-1',
          followUpIndex: 1,
          aiScore: 7.2,
          finalScore: 7.2,
          dualModelGrading: {
            statusCode: 'COUNCIL_R1_AGREEMENT',
            judgeAModel: 'gemini-3.8-flash',
            judgeBModel: 'gpt-5-mini',
            judgeAFinalScore: 7.0,
            judgeBFinalScore: 7.4,
            round1Delta: 0.4,
            hasRound2: false,
            isDegradedSingleModel: false,
          },
        },
      ],
    })

    expect(normalized.dualModelGrading?.judgeAFinalScore).toBe(8.0)
    expect(normalized.dualModelGrading?.judgeBFinalScore).toBe(8.5)
    expect(normalized.mainSubmissions?.[0]?.dualModelGrading?.statusCode).toBe('COUNCIL_ESCALATED')
    expect(normalized.followUpItems?.[0]?.dualModelGrading?.judgeBFinalScore).toBe(7.4)
  })
})
