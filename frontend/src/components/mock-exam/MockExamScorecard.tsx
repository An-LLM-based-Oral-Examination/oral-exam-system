import { ScorecardTotal } from '@/components/common/ScorecardTotal'
import { ResultQuestion, ResultQuestions } from '@/components/common/ResultQuestions'
import { StudentCriteriaTable } from '@/components/common/StudentCriteriaTable'
import { ExamPrompt } from '@/components/question/ExamPrompt'
import { formatViDateTime } from '@/lib/formatViDateTime'
import { useMemo } from 'react'
import { AlertTriangle, Clock3, MessageSquareText, Trophy } from 'lucide-react'
import { QuestionImage } from '@/components/question/QuestionImage'
import type {
  MockExamQuestionScore,
  MockExamScorecard as MockExamScorecardData,
} from '@/types/mockExam.types'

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
    <div className="rounded-xl bg-[#EAF3FF] px-3 py-2.5">
      <p className="text-sm font-bold text-[#164981]">{label}</p>
      <p className="mt-1.5 text-base font-medium leading-relaxed whitespace-pre-wrap text-[#162D48]">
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
    <div className="border-t border-[#B8CEE5] pt-3">
      <p className="flex items-center gap-1.5 text-[15px] font-bold text-[#086047]">
        <MessageSquareText className="size-3.5" />
        Nhận xét
      </p>
      <p className="mt-1.5 text-sm leading-relaxed text-[#1E3A5F]">
        {question.feedback?.trim() || 'Chưa có nhận xét cho câu này.'}
      </p>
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


  return (
    <div className="min-w-0 space-y-3 wrap-anywhere">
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
            <ScorecardTotal score={scorecard.totalScore} pending={isGradingPending} classification={displayClassification} />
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
      </section>

      <ResultQuestions
        items={mainQuestions}
        questionCount={scorecard.totalQuestions}
        getScore={question => isQuestionPendingEvaluation(question, isGradingPending) ? null : question.score}
        getKey={questionKey}
        getSection={(question) => question}
      >
        {(question, _index, first, points) => {
          const pendingMainEval = isQuestionPendingEvaluation(question, isGradingPending)
          const followUps =
            followUpsByParent.get(question.answerId ?? '') ??
            followUpsByParent.get(`order-${question.orderIndex}`) ??
            []

          return (
            <ResultQuestion first={first} summary={(
              <>
                <span className="min-w-0 flex-1">
                  <span className="text-xs font-bold text-[#1C4D8D]">
                    Câu {question.orderIndex}
                    {question.cloCode?.trim() ? ` · ${question.cloCode.trim()}` : ''} ·{' '}
                    {question.bloomLevel} · {difficultyLabel(question.difficulty)}
                    {followUps.length > 0 ? ` · ${followUps.length} câu phụ` : ''}
                  </span>
                  <span
                    className="mt-1 line-clamp-2 group-open/question:line-clamp-none text-base leading-relaxed font-semibold whitespace-pre-line text-[#0F2854]"
                  >
                    <ExamPrompt text={question.content} />
                  </span>
                </span>
                <span className="ml-auto flex items-center gap-2">
                  {pendingMainEval ? (
                    <span className="rounded-full border border-[#f3ddb0] bg-[#fff8eb] px-2.5 py-1 text-xs font-bold text-[#8a5511]">
                      Đang chờ hệ thống chấm điểm tự động
                    </span>
                  ) : points}
                </span>
              </>
            )}>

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
                <StudentCriteriaTable rows={question.criteriaScores} />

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
                      className="space-y-3 border-t border-[#92B5DA] pt-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3 [&>div:first-child]:flex-[1_1_12rem]">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#1C4D8D]">
                            Câu hỏi phụ {index + 1}
                          </p>
                          <p className="mt-1.5 text-base leading-relaxed font-semibold whitespace-pre-line text-[#0F2854]">
                            {followUp.content}
                          </p>
                        </div>
                        {pendingFollowUpEval ? (
                          <span className="max-w-full rounded-xl border border-[#f3ddb0] bg-[#fff8eb] px-2.5 py-1 text-xs font-bold text-[#8a5511]">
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
                      <StudentCriteriaTable rows={followUp.criteriaScores} />
                    </div>
                  )
                })}
              </div>
            </ResultQuestion>
          )
        }}
      </ResultQuestions>
    </div>
  )
}
