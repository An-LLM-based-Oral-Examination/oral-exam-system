import { formatViDateTime } from '@/lib/formatViDateTime'
import { useMemo, useState } from 'react'
import { AlertTriangle, ChevronDown, Clock3, MessageSquareText, Trophy } from 'lucide-react'
import { cn } from '@/lib/utils'
import { QuestionImage } from '@/components/question/QuestionImage'
import type {
  MockExamQuestionScore,
  MockExamScorecard as MockExamScorecardData,
} from '@/types/mockExam.types'

const CLASSIFICATION_STYLES: Record<string, string> = {
  'Xuất sắc': 'bg-[#edfbf6] text-[#0f765b]',
  Giỏi: 'bg-[#eefbf4] text-[#14765e]',
  Khá: 'bg-[#4988C4]/16 text-[#1C4D8D]',
  'Trung bình': 'bg-[#fff8eb] text-[#8a5511]',
  Yếu: 'bg-[#fff1f3] text-[#b8344b]',
  'Đang chờ chấm điểm': 'bg-[#fff8eb] text-[#8a5511]',
}

function isQuestionPendingEvaluation(
  question: MockExamQuestionScore,
  scorecardPending: boolean,
) {
  if (!scorecardPending) return false
  const hasAnswer = Boolean(question.transcript?.trim())
  const hasAiEvaluation =
    Boolean(question.feedback?.trim()) ||
    question.criteriaScores.some((c) => c.score > 0 || Boolean(c.comment?.trim())) ||
    question.score > 0
  return hasAnswer && !hasAiEvaluation
}

function formatDateTime(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return formatViDateTime(date, {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour12: false,
    timeZone: 'Asia/Ho_Chi_Minh',
  })
}

function formatScore(value: number, digits = 2) {
  return value.toFixed(digits)
}

function difficultyLabel(difficulty: string) {
  if (difficulty === 'easy') return 'Dễ'
  if (difficulty === 'medium') return 'Trung bình'
  if (difficulty === 'hard') return 'Khó'
  return difficulty
}

function questionKey(question: MockExamQuestionScore) {
  return question.answerId ?? `${question.questionId}-${question.orderIndex}-${question.isFollowUp ? 'fu' : 'main'}`
}

function AnswerBlock({
  label,
  transcript,
}: {
  label: string
  transcript: string | null | undefined
}) {
  return (
    <div className="rounded-xl bg-[#4988C4]/16 p-3">
      <p className="text-xs font-bold text-[#1C4D8D]">{label}</p>
      <p className="mt-1.5 text-sm leading-relaxed whitespace-pre-line text-[#0F2854]">
        {transcript?.trim() || 'Không có câu trả lời.'}
      </p>
    </div>
  )
}

function FeedbackBlock({
  question,
  pendingEvaluation = false,
}: {
  question: MockExamQuestionScore
  pendingEvaluation?: boolean
}) {
  if (pendingEvaluation) {
    return (
      <div className="rounded-xl border border-[#f3ddb0] bg-[#fffaf2] p-3">
        <p className="flex items-center gap-1.5 text-xs font-bold text-[#8a5511]">
          <Clock3 className="size-3.5" />
          Trạng thái chấm điểm
        </p>
        <p className="mt-1.5 text-sm leading-relaxed text-[#7c5313]">
          Đang chờ hệ thống chấm điểm tự động
        </p>
      </div>
    )
  }

  return (
    <div className="rounded-xl border border-[#d9f3ea] bg-[#f4fbf8] p-3">
      <p className="flex items-center gap-1.5 text-xs font-bold text-[#14765e]">
        <MessageSquareText className="size-3.5" />
        Nhận xét
      </p>
      <p className="mt-1.5 text-sm leading-relaxed text-[#1E3A5F]">
        {question.feedback?.trim() || 'Chưa có nhận xét cho câu này.'}
      </p>
      {question.confidenceScore !== null && question.confidenceScore !== undefined && (
        <p className="mt-2 text-xs text-[#1E3A5F]">
          Độ tin cậy {Math.round(question.confidenceScore * 100)}%
        </p>
      )}
    </div>
  )
}

function CriteriaBlock({ question }: { question: MockExamQuestionScore }) {
  if (question.criteriaScores.length === 0) return null
  return (
    <div className="space-y-2">
      {question.criteriaScores.map((criterion) => {
        const ratio =
          criterion.maxScore > 0
            ? Math.min(100, Math.max(0, (criterion.score / criterion.maxScore) * 100))
            : 0
        return (
          <div key={criterion.criterionId} className="rounded-xl border border-[#CBD8E6] px-3 py-2.5">
            <div className="flex items-start justify-between gap-3">
              <p className="text-sm font-bold text-[#0F2854]">
                {criterion.criterionName}
                {criterion.cloCode?.trim() ? (
                  <span className="ml-1.5 inline-flex rounded-full border border-[#9EB7D2] bg-[#E7F3FB] px-2 py-0.5 text-[11px] font-semibold text-[#1C4D8D]">
                    {criterion.cloCode.trim()}
                  </span>
                ) : null}
              </p>
              <p className="shrink-0 text-sm font-bold text-[#1C4D8D]">
                {formatScore(criterion.score, 1)}/{formatScore(criterion.maxScore, 1)}
              </p>
            </div>
            <div className="mt-2 overflow-hidden rounded-full progress-track">
              <div className="h-full rounded-full progress-fill" style={{ width: `${ratio}%` }} />
            </div>
            {criterion.comment && (
              <p className="mt-2 text-sm leading-relaxed text-[#1E3A5F]">{criterion.comment}</p>
            )}
          </div>
        )
      })}
    </div>
  )
}

export function MockExamScorecard({ scorecard }: { scorecard: MockExamScorecardData }) {
  const isGradingPending =
    Boolean(scorecard.isGradingPending) || scorecard.classification === 'Đang chờ chấm điểm'
  const displayClassification = isGradingPending ? 'Đang chờ chấm điểm' : scorecard.classification

  const mainQuestions = useMemo(
    () => scorecard.questions.filter((item) => !item.isFollowUp),
    [scorecard.questions],
  )
  const cloBreakdown = useMemo(() => {
    if (isGradingPending) return []
    const grouped = new Map<string, { cloCode: string; count: number; totalScore: number }>()
    for (const question of mainQuestions) {
      const code = question.cloCode?.trim()
      if (!code) continue
      const key = code.toUpperCase()
      const existing = grouped.get(key)
      if (existing) {
        existing.count += 1
        existing.totalScore += question.score
      } else {
        grouped.set(key, { cloCode: code, count: 1, totalScore: question.score })
      }
    }
    return Array.from(grouped.values()).map((entry) => ({
      cloCode: entry.cloCode,
      count: entry.count,
      averageScore: entry.count > 0 ? entry.totalScore / entry.count : 0,
    }))
  }, [isGradingPending, mainQuestions])
  const followUpsByParent = useMemo(() => {
    const map = new Map<string, MockExamQuestionScore[]>()
    for (const item of scorecard.questions) {
      if (!item.isFollowUp) continue
      const parentKey =
        item.parentAnswerId ??
        mainQuestions.find((main) => main.orderIndex === item.orderIndex)?.answerId ??
        `order-${item.orderIndex}`
      const list = map.get(parentKey) ?? []
      list.push(item)
      map.set(parentKey, list)
    }
    return map
  }, [mainQuestions, scorecard.questions])

  const [openQuestionKey, setOpenQuestionKey] = useState<string | null>(() =>
    mainQuestions[0] ? questionKey(mainQuestions[0]) : null,
  )
  const classificationClassName =
    CLASSIFICATION_STYLES[displayClassification] ?? 'bg-[#4988C4]/16 text-[#1E3A5F]'

  return (
    <div className="space-y-3">
      <section className="overflow-hidden rounded-2xl border border-[#9EB7D2] bg-white shadow-[0_6px_18px_rgba(23,48,96,0.06)]">
        <div className="bg-[linear-gradient(118deg,#0F2854_0%,#163E74_58%,#1C4D8D_100%)] px-5 py-5 text-white">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-xs font-bold tracking-[0.08em] text-[#BDE8F5] uppercase">
                <Trophy className="size-3.5" />
                Bảng điểm thi thử
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <p className="inline-flex rounded-full border border-white/40 bg-white/15 px-2.5 py-1 text-xs font-bold">
                  {scorecard.courseCode}
                </p>
                {scorecard.cloCode?.trim() ? (
                  <p className="inline-flex rounded-full border border-white/40 bg-white/15 px-2.5 py-1 text-xs font-bold text-[#BDE8F5]">
                    {scorecard.cloCode.trim()}
                  </p>
                ) : null}
              </div>
              <h2 className="mt-2 text-xl leading-snug font-bold">{scorecard.courseName}</h2>
              <p className="mt-2 text-sm text-[#d5e2f7]">
                {scorecard.answeredQuestions}/{scorecard.totalQuestions} câu đã trả lời ·{' '}
                {scorecard.durationMinutes} phút
              </p>
            </div>
            <div className="flex items-center gap-3 self-start rounded-2xl bg-white/10 px-4 py-3">
              <div>
                <p className="text-xs font-semibold text-[#BDE8F5]">Điểm</p>
                {isGradingPending ? (
                  <p className="text-2xl leading-none font-black tracking-[-0.02em] sm:text-3xl">
                    Chờ chấm
                  </p>
                ) : (
                  <p className="text-4xl leading-none font-black tracking-[-0.04em]">
                    {formatScore(scorecard.totalScore)}
                    <span className="ml-1 text-sm font-semibold text-[#BDE8F5]">/10</span>
                  </p>
                )}
              </div>
              <span
                className={cn(
                  'rounded-full border border-current/25 px-3 py-1 text-xs font-bold',
                  classificationClassName,
                )}
              >
                {displayClassification}
              </span>
            </div>
          </div>
        </div>
        <div className="grid gap-1 px-5 py-3 text-sm text-[#1E3A5F] sm:grid-cols-2">
          <p>Bắt đầu: {formatDateTime(scorecard.startedAt)}</p>
          <p>Nộp bài: {formatDateTime(scorecard.submittedAt)}</p>
        </div>
        {isGradingPending && (
          <div
            role="status"
            className="mx-5 mb-4 flex items-start gap-2.5 rounded-xl border border-[#f3ddb0] bg-[#fff8eb] p-3 text-sm leading-relaxed text-[#8a5511]"
          >
            <Clock3 className="mt-0.5 size-4 shrink-0 text-[#b45309]" />
            <span>
              Bài thi thử đã được lưu an toàn. Hệ thống chấm điểm AI đang xử lý tự động và sẽ cập nhật điểm số trong ít phút.
            </span>
          </div>
        )}
        {scorecard.isOverdue && (
          <div className="mx-5 mb-4 flex items-start gap-2 rounded-xl border border-[#f1c7ce] bg-[#fff5f6] p-3 text-sm leading-relaxed text-[#ae3d50]">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            Bài được nộp sau giờ cho phép. Các câu chưa trả lời được tính 0 điểm.
          </div>
        )}
        {cloBreakdown.length > 0 && (
          <div className="border-t border-[#E2ECF5] bg-[#F8FBFE] px-5 py-3">
            <p className="text-xs font-bold tracking-[0.04em] text-[#1C4D8D] uppercase">
              Tổng hợp điểm theo chuẩn đầu ra (CLO)
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {cloBreakdown.map((item) => (
                <div
                  key={item.cloCode}
                  className="inline-flex items-center gap-2 rounded-xl border border-[#BFD4E8] bg-white px-3 py-1.5 text-xs text-[#0F2854]"
                >
                  <span className="font-bold text-[#1C4D8D]">
                    {item.cloCode} · {item.count} câu
                  </span>
                  <span className="rounded-full bg-[#E7F3FB] px-2 py-0.5 font-bold text-[#0F2854] tabular-nums">
                    {formatScore(item.averageScore)}/10
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      <div className="space-y-2">
        {mainQuestions.map((question) => {
          const key = questionKey(question)
          const isOpen = openQuestionKey === key
          const pendingMainEval = isQuestionPendingEvaluation(question, isGradingPending)
          const followUps =
            followUpsByParent.get(question.answerId ?? '') ??
            followUpsByParent.get(`order-${question.orderIndex}`) ??
            []

          return (
            <article
              key={key}
              className="overflow-hidden rounded-2xl border border-[#9EB7D2] bg-white"
            >
              <button
                type="button"
                onClick={() => setOpenQuestionKey(isOpen ? null : key)}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-[#4988C4]/18"
                aria-expanded={isOpen}
              >
                <span className="min-w-0">
                  <span className="text-xs font-bold text-[#1C4D8D]">
                    Câu {question.orderIndex}
                    {question.cloCode?.trim() ? ` · ${question.cloCode.trim()}` : ''} ·{' '}
                    {question.bloomLevel} · {difficultyLabel(question.difficulty)}
                    {followUps.length > 0 ? ` · ${followUps.length} câu phụ` : ''}
                  </span>
                  <span
                    className={cn(
                      'mt-1 block text-sm leading-relaxed font-semibold whitespace-pre-line text-[#0F2854]',
                      !isOpen && 'line-clamp-2',
                    )}
                  >
                    {question.content}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {pendingMainEval ? (
                    <span className="rounded-full border border-[#f3ddb0] bg-[#fff8eb] px-2.5 py-1 text-xs font-bold text-[#8a5511]">
                      Đang chờ hệ thống chấm điểm tự động
                    </span>
                  ) : (
                    <span className="rounded-full bg-[#4988C4]/16 px-2.5 py-1 text-sm font-bold text-[#1C4D8D]">
                      {formatScore(question.score, 1)}/10
                    </span>
                  )}
                  <ChevronDown
                    className={cn('size-4 text-[#1E3A5F] transition', isOpen && 'rotate-180')}
                  />
                </span>
              </button>

              {isOpen && (
                <div className="space-y-3 border-t border-[#CBD8E6] px-4 py-4">
                  {question.imageUrl?.trim() ? (
                    <div className="overflow-hidden rounded-xl border border-[#CBD8E6] bg-white p-3">
                      <QuestionImage
                        imageUrl={question.imageUrl}
                        imageAlt={question.imageAlt}
                        framed={false}
                        showCaption={false}
                        className="w-full overflow-hidden rounded-xl"
                      />
                    </div>
                  ) : null}
                  <AnswerBlock label="Câu trả lời" transcript={question.transcript} />
                  <FeedbackBlock question={question} pendingEvaluation={pendingMainEval} />
                  <CriteriaBlock question={question} />

                  {followUps.map((followUp, index) => {
                    const pendingFollowUpEval = isQuestionPendingEvaluation(
                      followUp,
                      isGradingPending,
                    )
                    const singleFuCriterion =
                      followUp.criteriaScores.length === 1 ? followUp.criteriaScores[0] : null
                    const showSingleCriterionScale =
                      singleFuCriterion &&
                      singleFuCriterion.maxScore > 0 &&
                      singleFuCriterion.maxScore < 10

                    return (
                      <div
                        key={questionKey(followUp)}
                        className="space-y-3 rounded-2xl border border-[#9EB7D2] bg-[#F4FBFD] p-3.5"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[#1C4D8D]">
                              Câu hỏi phụ {index + 1}
                            </p>
                            <p className="mt-1.5 text-sm leading-relaxed font-semibold whitespace-pre-line text-[#0F2854]">
                              {followUp.content}
                            </p>
                          </div>
                          {pendingFollowUpEval ? (
                            <span className="shrink-0 rounded-full border border-[#f3ddb0] bg-[#fff8eb] px-2.5 py-1 text-xs font-bold text-[#8a5511]">
                              Đang chờ hệ thống chấm điểm tự động
                            </span>
                          ) : (
                            <span className="shrink-0 rounded-full border border-[#9EB7D2] bg-white px-2.5 py-1 text-sm font-bold text-[#1C4D8D]">
                              {showSingleCriterionScale
                                ? `${formatScore(singleFuCriterion.score, 1)}/${formatScore(singleFuCriterion.maxScore, 1)}đ (${formatScore(followUp.score, 1)}/10)`
                                : `${formatScore(followUp.score, 1)}/10`}
                            </span>
                          )}
                        </div>
                        <AnswerBlock label="Câu trả lời phụ" transcript={followUp.transcript} />
                        <FeedbackBlock
                          question={followUp}
                          pendingEvaluation={pendingFollowUpEval}
                        />
                        <CriteriaBlock question={followUp} />
                      </div>
                    )
                  })}
                </div>
              )}
            </article>
          )
        })}
      </div>
    </div>
  )
}
