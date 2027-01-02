import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MockExamScorecard } from '../MockExamScorecard'
import apiClient from '@/services/api.client'
import { mockExamService } from '@/services/mockExam.service'
import type { MockExamScorecard as MockExamScorecardData } from '@/types/mockExam.types'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const basePendingScorecard: MockExamScorecardData = {
  sessionId: '11111111-1111-4111-8111-111111111111',
  courseId: '22222222-2222-4222-8222-222222222222',
  courseCode: 'PRN231',
  courseName: 'Building Cross-Platform Back-End Application With .NET',
  totalScore: 0,
  classification: 'Đang chờ chấm điểm',
  isGradingPending: true,
  totalQuestions: 2,
  answeredQuestions: 1,
  durationMinutes: 20,
  isOverdue: false,
  startedAt: '2026-11-18T08:00:00Z',
  submittedAt: '2026-11-18T08:15:00Z',
  questions: [
    {
      questionId: '33333333-3333-4333-8333-333333333333',
      orderIndex: 1,
      title: 'CQRS Pattern',
      content: 'Giải thích cơ chế tách đọc và ghi trong CQRS.',
      bloomLevel: 'Understand',
      difficulty: 'medium',
      transcript: 'CQRS tách riêng mô hình Command ghi dữ liệu và Query truy vấn dữ liệu.',
      score: 0,
      feedback: null,
      confidenceScore: null,
      criteriaScores: [],
      isFollowUp: false,
      answerId: '44444444-4444-4444-8444-444444444444',
    },
    {
      questionId: '55555555-5555-4555-8555-555555555555',
      orderIndex: 2,
      title: 'Outbox Pattern',
      content: 'Khi nào cần dùng Transactional Outbox?',
      bloomLevel: 'Apply',
      difficulty: 'hard',
      transcript: null,
      score: 0,
      feedback: null,
      confidenceScore: null,
      criteriaScores: [],
      isFollowUp: false,
      answerId: null,
    },
  ],
}

describe('MockExamScorecard deferred grading UI', () => {
  it('keeps SE metadata out of English results, including custom course codes', () => {
    const scorecard = { ...basePendingScorecard, cloCode: 'CLO99' }
    const { rerender } = render(<MockExamScorecard scorecard={scorecard} />)
    expect(screen.getByText('CLO99')).toBeInTheDocument()
    expect(screen.getByText(/Understand/)).toBeInTheDocument()
    for (const [courseCode, academicProgramCode] of [['PEN401', ''], ['COM101', 'ENT27']]) {
      rerender(<MockExamScorecard scorecard={{ ...scorecard, courseCode, academicProgramCode }} />)
      expect(screen.queryByText(/CLO99|Understand|Trung bình/)).not.toBeInTheDocument()
      expect(screen.getByText('Chờ chấm')).toBeInTheDocument()
    }
  })

  it('displays "Chờ chấm" instead of "0.00 / 10" and calm pending notice when isGradingPending is true', () => {
    render(<MockExamScorecard scorecard={basePendingScorecard} />)

    expect(screen.getByText('Chờ chấm')).toBeInTheDocument()
    expect(screen.getByText('Đang chờ chấm điểm')).toBeInTheDocument()
    expect(
      screen.getByText(
        /Bài thi thử đã được lưu an toàn\. Hệ thống chấm điểm AI đang xử lý tự động/,
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText('0.00')).toBeNull()

    // Câu 1 đã trả lời nhưng chưa có đánh giá AI -> hiện trạng thái chờ chấm thay vì 0.0/10
    expect(screen.getAllByText('Đang chờ hệ thống chấm điểm tự động').length).toBeGreaterThanOrEqual(
      1,
    )
    expect(screen.queryByText(/Độ tin cậy 100%/)).toBeNull()
    expect(
      screen.getByText(
        'CQRS tách riêng mô hình Command ghi dữ liệu và Query truy vấn dữ liệu.',
      ),
    ).toBeInTheDocument()
  })

  it('still treats answered question as pending when ungraded zero-score rubric criteria placeholders are present', () => {
    const scorecardWithZeroPlaceholders: MockExamScorecardData = {
      ...basePendingScorecard,
      questions: [
        {
          ...basePendingScorecard.questions[0],
          criteriaScores: [
            {
              criterionId: 'c1',
              criterionName: 'CQRS Separation',
              bloomLevel: 'Understand',
              maxScore: 5,
              score: 0,
              comment: '',
            },
          ],
        },
      ],
    }

    render(<MockExamScorecard scorecard={scorecardWithZeroPlaceholders} />)
    expect(screen.getAllByText('Đang chờ hệ thống chấm điểm tự động').length).toBeGreaterThanOrEqual(
      1,
    )
  })

  it('renders numeric total score and question scores normally when grading is completed', () => {
    const gradedScorecard: MockExamScorecardData = {
      ...basePendingScorecard,
      totalScore: 8.5,
      classification: 'Giỏi',
      isGradingPending: false,
      questions: [
        {
          ...basePendingScorecard.questions[0],
          score: 8.5,
          feedback: 'Trình bày rõ ràng bản chất CQRS.',
        },
      ],
    }

    render(<MockExamScorecard scorecard={gradedScorecard} />)

    expect(screen.getByText('8.50')).toBeInTheDocument()
    expect(screen.getByText('Giỏi')).toBeInTheDocument()
    expect(screen.queryByText('Chờ chấm')).toBeNull()
    expect(screen.getByText('4.25/5.00 đ')).toBeInTheDocument()
  })

  it('normalizes isGradingPending from HTTP 202 submitSession response', async () => {
    vi.spyOn(apiClient, 'post').mockResolvedValue({
      status: 202,
      data: {
        sessionId: '11111111-1111-4111-8111-111111111111',
        courseId: '22222222-2222-4222-8222-222222222222',
        courseCode: 'PRN231',
        courseName: 'Back-End .NET',
        totalScore: 0,
        classification: 'Đang chờ chấm điểm',
        IsGradingPending: true,
        totalQuestions: 1,
        answeredQuestions: 1,
        durationMinutes: 20,
        isOverdue: false,
        startedAt: '2026-11-18T08:00:00Z',
        submittedAt: '2026-11-18T08:15:00Z',
        questions: [],
      },
    } as never)

    const result = await mockExamService.submitSession('11111111-1111-4111-8111-111111111111')
    expect(result.isGradingPending).toBe(true)
    expect(result.classification).toBe('Đang chờ chấm điểm')
  })

  it('M1-4: normalizes and renders cloCode, transcriptBufferSeconds, and maxFollowUps across scorecard and startSession', async () => {
    vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      data: {
        sessionId: '11111111-1111-4111-8111-111111111111',
        courseId: '22222222-2222-4222-8222-222222222222',
        courseCode: 'PRN231',
        courseName: 'Back-End .NET',
        hasFollowUp: true,
        durationMinutes: 20,
        transcriptBufferSeconds: 90,
        maxFollowUps: 3,
        startedAt: '2026-11-18T08:00:00Z',
        expiresAt: '2026-11-18T08:20:00Z',
        usedQuota: 1,
        remainingQuota: 2,
        maxDailyQuota: 3,
        questions: [
          {
            id: '33333333-3333-4333-8333-333333333333',
            orderIndex: 1,
            title: 'CQRS Pattern',
            content: 'Giải thích CQRS.',
            bloomLevel: 'Understand',
            difficulty: 'medium',
            cloCode: 'CLO2',
            rubricCriteria: [{ name: 'Nội dung', maxScore: 10 }],
          },
        ],
      },
    } as never)

    const started = await mockExamService.startSession(
      '22222222-2222-4222-8222-222222222222',
      true,
    )
    expect(started.transcriptBufferSeconds).toBe(90)
    expect(started.maxFollowUps).toBe(3)
    expect(started.questions[0].cloCode).toBe('CLO2')

    const scorecardWithClo: MockExamScorecardData = {
      ...basePendingScorecard,
      cloCode: 'CLO-TONG',
      totalScore: 8.0,
      classification: 'Giỏi',
      isGradingPending: false,
      questions: [
        {
          ...basePendingScorecard.questions[0],
          cloCode: 'CLO2',
          score: 8.0,
          criteriaScores: [
            {
              criterionId: '66666666-6666-4666-8666-666666666666',
              criterionName: 'CQRS Separation',
              bloomLevel: 'Understand',
              cloCode: 'CLO2-CRIT',
              maxScore: 10,
              score: 8,
              comment: 'Tốt',
            },
          ],
        },
      ],
    }

    const { rerender } = render(<MockExamScorecard scorecard={scorecardWithClo} />)
    expect(screen.getByText('CLO-TONG')).toBeInTheDocument()
    expect(screen.getByText(/CLO2 · Understand/i)).toBeInTheDocument()
    expect(screen.getByText('CLO2-CRIT')).toBeInTheDocument()
    expect(screen.queryByRole('tablist')).toBeNull()
    const second = {
      ...scorecardWithClo.questions[0], questionId: 'q2', answerId: 'answer2',
      orderIndex: 2, cloCode: 'CLO3', criteriaScores: [],
    }
    rerender(<MockExamScorecard scorecard={{
      ...scorecardWithClo, questions: [...scorecardWithClo.questions, second],
    }} />)
    const secondTitle = screen.getByText(/Câu 2 · CQRS Pattern/i)
    expect(secondTitle.closest('details')).not.toHaveAttribute('open')
    fireEvent.click(secondTitle)
    expect(secondTitle.closest('details')).toHaveAttribute('open')
    const criteria = screen.getByText('Tiêu chí chấm')
    expect(criteria.closest('details')).not.toHaveAttribute('open')
    fireEvent.click(criteria)
    expect(criteria.closest('details')).toHaveAttribute('open')
    expect(screen.getByText('CLO2-CRIT')).toBeVisible()
  })
})

it('groups both oral follow-ups under the matching section answer without double counting', () => {
  const main = { ...basePendingScorecard.questions[0], answerId: 'a1' }
  const followUps = [1, 2].map(i => ({
    ...main, answerId: 'fu' + i, parentAnswerId: main.answerId, isFollowUp: true,
    content: 'Phát vấn ' + i, transcript: 'Trả lời bổ sung ' + i, feedback: 'Góp ý ' + i, score: 7,
  }))
  render(<MockExamScorecard scorecard={{
    ...basePendingScorecard, isGradingPending: false, classification: 'Khá',
    questions: [main, ...followUps],
    sectionBreakdowns: [{
      sectionId: 's1', sectionTitle: 'Lý thuyết', maxPoints: 10, earnedPoints: 6,
      slots: [{ slotId: 'q1', questionTypeName: 'Vấn đáp', maxPoints: 10, earnedPoints: 6,
        rawScore10: 6, itemBreakdowns: [{ answerId: 'a1', promptText: 'Câu chính', score: 6 }] }],
    }],
  }} />)
  for (const i of [1, 2]) {
    expect(screen.getByText('Phát vấn ' + i)).toBeInTheDocument()
    expect(screen.getByText('Trả lời bổ sung ' + i)).toBeInTheDocument()
    expect(screen.getByText('Góp ý ' + i)).toBeInTheDocument()
  }
  expect(screen.getByText('6.00/10.00 đ')).toBeInTheDocument()
})

it('uses the blueprint weights on tabs, groups English subitems and opens Writing separately', () => {
  const questions = ['one', 'two', 'essay'].map((answerId, index) => ({
    ...basePendingScorecard.questions[0], answerId, title: index < 2 ? 'Reading' : 'Writing',
    orderIndex: index < 2 ? 1 : 2, transcript: 'Response ' + index, feedback: 'Feedback ' + index,
  }))
  render(<MockExamScorecard scorecard={{
    ...basePendingScorecard, isGradingPending: false, classification: 'Khá', questions,
    sectionBreakdowns: [
      { sectionId: 'a', sectionTitle: 'Part 1 · Reading', maxPoints: 6.5, earnedPoints: 3.25,
        slots: [{ slotId: 'a1', questionTypeName: 'Đọc hiểu', maxPoints: 6.5, earnedPoints: 3.25,
          rawScore10: 5, itemBreakdowns: [
            { answerId: 'one', promptText: 'Who?', score: 4 },
            { answerId: 'two', promptText: 'Where?', score: 6 },
          ] }] },
      { sectionId: 'b', sectionTitle: 'Part 2 · Writing', maxPoints: 3.5, earnedPoints: 2.8,
        slots: [{ slotId: 'b1', questionTypeName: 'Viết luận', maxPoints: 3.5, earnedPoints: 2.8,
          rawScore10: 8, itemBreakdowns: [
            { answerId: 'essay', promptText: 'Write an essay', score: 8, inputModality: 'TEXT' },
          ] }] },
    ],
  }} />)
  expect(screen.getByRole('tab', { name: /Phần 1/ })).toHaveTextContent('3,25/6,5 đ')
  expect(screen.getByText('3.25/6.50 đ')).toBeVisible()
  expect(screen.getByText('Ý 1')).toBeVisible()
  expect(screen.getByText('Ý 2')).toBeVisible()
  expect(screen.getByText('Response 1')).toBeVisible()
  expect(screen.queryByText('Bài viết của bạn')).toBeNull()
  fireEvent.click(screen.getByRole('tab', { name: /Phần 2/ }))
  expect(screen.getByRole('heading', { name: 'Writing' })).toBeVisible()
  expect(screen.getByText('2.80/3.50 đ')).toBeVisible()
  expect(screen.getByText('Bài viết của bạn')).toBeVisible()
  expect(screen.getByText('Response 2')).toBeVisible()
  expect(screen.getByText('2 từ')).toBeVisible()
  expect(screen.queryByText('Ý 1')).toBeNull()
})

it.each([false, true])('shows the cloze word without playback (audio available: %s)', (hasClozeAudio) => {
  render(<MockExamScorecard scorecard={{
    ...basePendingScorecard, isGradingPending: false, classification: 'Yếu', questions: [],
    sectionBreakdowns: [{
      sectionId: 'cloze', sectionTitle: 'Reading', maxPoints: 1, earnedPoints: 0,
      slots: [{
        slotId: 'word', archetypeCode: 'ORAL_CLOZE_READ_ALOUD', questionTypeName: 'Điền từ',
        maxPoints: 1, earnedPoints: 0, rawScore10: 0,
        itemBreakdowns: [{ answerId: 'empty', hasClozeAudio, promptText: 'Read aloud', score: 0 }],
      }],
    }],
  }} />)
  expect(screen.getByRole('group', { name: 'Từ 1' })).toBeVisible()
  expect(screen.queryByText('Nghe lại từ')).toBeNull()
  expect(screen.getByText('Chưa nhận dạng được từ này.')).toBeVisible()
  expect(screen.queryByRole('tablist')).toBeNull()
})
