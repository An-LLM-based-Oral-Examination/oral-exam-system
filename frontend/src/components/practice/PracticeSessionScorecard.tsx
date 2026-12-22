import { formatViDateTime } from '@/lib/formatViDateTime'
import { useMemo, useState } from 'react'
import { ChevronDown, MessageSquareText, Sparkles, Trophy } from 'lucide-react'
import { cn } from '@/lib/utils'
import { QuestionImage } from '@/components/question/QuestionImage'
import {
  getLivePersonaLabel,
  getLiveTerminationReasonLabel,
  parseLiveTranscriptJson,
} from '@/utils/livePracticeStorage'
import type {
  PracticeAnswerDetail,
  PracticeEvaluationDetail,
  PracticeQuestion,
  PracticeSessionDetail,
} from '@/types/practice.types'

const CLASSIFICATION_STYLES: Record<string, string> = {
  'Xuất sắc': 'bg-[#edfbf6] text-[#0f765b]',
  Giỏi: 'bg-[#eefbf4] text-[#14765e]',
  Khá: 'bg-[#4988C4]/16 text-[#1C4D8D]',
  'Trung bình': 'bg-[#fff8eb] text-[#8a5511]',
  Yếu: 'bg-[#fff1f3] text-[#b8344b]',
  'Đang chấm': 'bg-[#fff8eb] text-[#8a5511]',
  'Chưa có điểm': 'bg-[#eef5fd] text-[#0F2854]',
}

function classifyScore(score: number | null): string {
  if (score === null || !Number.isFinite(score)) return 'Chưa có điểm'
  if (score >= 9.0) return 'Xuất sắc'
  if (score >= 8.0) return 'Giỏi'
  if (score >= 6.5) return 'Khá'
  if (score >= 5.0) return 'Trung bình'
  return 'Yếu'
}

function formatDateTime(value: string | null) {
  if (!value) return 'Chưa kết thúc'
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

function formatScore(value: number | null, digits = 2) {
  if (value === null || !Number.isFinite(value)) return '—'
  return value.toFixed(digits)
}

function AnswerBlock({
  label,
  transcript,
}: {
  label: string
  transcript: string | null | undefined
}) {
  const cleaned = transcript?.trim()
  const isSkipped =
    !cleaned || cleaned === '[Không trả lời — Nộp bài sớm]' || cleaned === '[Bỏ qua câu hỏi]'
  return (
    <div className="rounded-xl bg-[#4988C4]/16 p-3">
      <p className="text-xs font-bold text-[#1C4D8D]">{label}</p>
      <p className="mt-1.5 text-sm leading-relaxed whitespace-pre-line text-[#0F2854]">
        {isSkipped ? 'Không có câu trả lời (Bỏ trống hoặc nộp sớm).' : cleaned}
      </p>
    </div>
  )
}

function FeedbackBlock({
  feedback,
  confidenceScore,
  status,
}: {
  feedback: string | null | undefined
  confidenceScore?: number | null
  status?: string
}) {
  return (
    <div className="rounded-xl border border-[#d9f3ea] bg-[#f4fbf8] p-3">
      <p className="flex items-center gap-1.5 text-xs font-bold text-[#14765e]">
        <MessageSquareText className="size-3.5" />
        Nhận xét đánh giá chi tiết
      </p>
      <p className="mt-1.5 text-sm leading-relaxed whitespace-pre-line text-[#1E3A5F]">
        {feedback?.trim() ||
          (status === 'pending' || status === 'grading'
            ? 'Đang chấm điểm câu trả lời này...'
            : 'Chưa có nhận xét cho câu hỏi này.')}
      </p>
      {confidenceScore !== null && confidenceScore !== undefined && (
        <p className="mt-2 text-xs text-[#1E3A5F]">
          Độ khớp tiêu chí: {Math.round(confidenceScore * 100)}%
        </p>
      )}
    </div>
  )
}

function CriteriaBlock({ criteriaScores }: { criteriaScores: PracticeEvaluationDetail[] }) {
  if (!criteriaScores || criteriaScores.length === 0) return null
  return (
    <div className="space-y-2">
      <p className="text-xs font-bold tracking-[0.04em] text-[#1C4D8D] uppercase">
        Chi tiết theo tiêu chí chấm
      </p>
      {criteriaScores.map((criterion, idx) => {
        const maxScore = criterion.maxScore && criterion.maxScore > 0 ? criterion.maxScore : 10
        const ratio = Math.min(100, Math.max(0, (criterion.score / maxScore) * 100))
        return (
          <div
            key={`${criterion.criterionId}-${idx}`}
            className="rounded-xl border border-[#CBD8E6] bg-white px-3 py-2.5"
          >
            <div className="flex items-start justify-between gap-3">
              <p className="text-sm font-bold text-[#0F2854]">{criterion.criterionName}</p>
              <p className="shrink-0 text-sm font-bold text-[#1C4D8D]">
                {formatScore(criterion.score, 1)}/{formatScore(maxScore, 1)} điểm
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

interface CombinedQuestionItem {
  key: string
  orderIndex: number
  questionId: string
  content: string
  imageUrl?: string | null
  imageAlt?: string | null
  rubricCriteria: string[]
  mainAnswer: PracticeAnswerDetail | null
  followUpAnswers: Array<{
    answer: PracticeAnswerDetail
    promptText: string
  }>
}

function computeEffectiveQuestionScore(
  item: CombinedQuestionItem,
  isCompleted: boolean,
): number | null {
  const mainScore = item.mainAnswer?.totalScore
  const fuScores = item.followUpAnswers
    .map((fu) => fu.answer.totalScore)
    .filter((s): s is number => s !== null && s !== undefined && Number.isFinite(s))
  if (mainScore === null || mainScore === undefined || !Number.isFinite(mainScore)) {
    if (fuScores.length > 0) {
      return Math.round((fuScores.reduce((acc, s) => acc + s, 0) / fuScores.length) * 100) / 100
    }
    return isCompleted ? 0 : null
  }
  if (fuScores.length === 0) {
    return mainScore
  }

  const mainCriteria = item.mainAnswer?.criteriaScores ?? []
  if (mainCriteria.length > 1) {
    const mergedScores = mainCriteria.map((c) => ({
      criterionId: c.criterionId,
      criterionName: c.criterionName,
      score: c.score,
      maxScore: c.maxScore ?? 0,
    }))
    let hasCriterionImprovement = false

    for (const fu of item.followUpAnswers) {
      for (const fuCrit of fu.answer.criteriaScores ?? []) {
        const target = mergedScores.find(
          (m) =>
            m.criterionId === fuCrit.criterionId ||
            (m.criterionName &&
              fuCrit.criterionName &&
              m.criterionName.toLowerCase() === fuCrit.criterionName.toLowerCase()),
        )
        if (target && fuCrit.score > target.score) {
          target.score =
            target.maxScore > 0 ? Math.min(fuCrit.score, target.maxScore) : fuCrit.score
          hasCriterionImprovement = true
        }
      }
    }

    if (hasCriterionImprovement) {
      const mergedSum = mergedScores.reduce((acc, c) => acc + c.score, 0)
      return Math.min(10, Math.max(0, Math.round(mergedSum * 100) / 100))
    }
  }

  const avgFu = fuScores.reduce((acc, s) => acc + s, 0) / fuScores.length
  if (avgFu >= mainScore) {
    return Math.min(10, Math.max(0, Math.round(Math.max(mainScore, ...fuScores) * 100) / 100))
  }
  const weighted = Math.round((mainScore * 0.7 + avgFu * 0.3) * 100) / 100
  return Math.min(10, Math.max(0, Math.max(mainScore, weighted)))
}

export function PracticeSessionScorecard({ session }: { session: PracticeSessionDetail }) {
  const combinedQuestions = useMemo<CombinedQuestionItem[]>(() => {
    const questionMap = new Map<string, PracticeQuestion>()
    session.questions.forEach((q) => questionMap.set(q.questionId, q))

    const mainAnswers = session.answers.filter((a) => !a.isFollowUp)
    const followUpAnswers = session.answers.filter((a) => a.isFollowUp)

    const orderedQuestionIds: string[] = []
    session.questions.forEach((q) => {
      if (!orderedQuestionIds.includes(q.questionId)) {
        orderedQuestionIds.push(q.questionId)
      }
    })
    mainAnswers.forEach((a) => {
      if (!orderedQuestionIds.includes(a.questionId)) {
        orderedQuestionIds.push(a.questionId)
      }
    })

    return orderedQuestionIds.map((questionId, idx) => {
      const qMeta = questionMap.get(questionId)
      const qMainAnswers = mainAnswers.filter((a) => a.questionId === questionId)
      const mainAnswer = qMainAnswers[qMainAnswers.length - 1] ?? null

      const relatedFollowUps = followUpAnswers.filter(
        (fu) =>
          (mainAnswer && fu.parentAnswerId === mainAnswer.answerId) ||
          fu.questionId === questionId,
      )

      const followUpsWithPrompts = relatedFollowUps.map((fu, fuIdx) => {
        let promptText = 'Câu hỏi phụ đào sâu theo ngữ cảnh câu trả lời'
        if (fu.promptText?.trim()) {
          promptText = fu.promptText.trim()
        } else {
          const directParent =
            fu.parentAnswerId && (fuIdx === 0 || fu.parentAnswerId !== mainAnswer?.answerId)
              ? session.answers.find((a) => a.answerId === fu.parentAnswerId)
              : null
          if (directParent?.followUpPrompt?.trim()) {
            promptText = directParent.followUpPrompt.trim()
          } else if (fuIdx === 0 && mainAnswer?.followUpPrompt?.trim()) {
            promptText = mainAnswer.followUpPrompt.trim()
          } else if (fuIdx > 0 && relatedFollowUps[fuIdx - 1]?.followUpPrompt?.trim()) {
            promptText = relatedFollowUps[fuIdx - 1].followUpPrompt!.trim()
          }
        }
        return {
          answer: fu,
          promptText,
        }
      })

      return {
        key: `${questionId}-${idx}`,
        orderIndex: idx + 1,
        questionId,
        content: qMeta?.content ?? `Câu hỏi luyện tập #${idx + 1}`,
        imageUrl: qMeta?.imageUrl,
        imageAlt: qMeta?.imageAlt,
        rubricCriteria: qMeta?.rubricCriteria ?? [],
        mainAnswer,
        followUpAnswers: followUpsWithPrompts,
      }
    })
  }, [session.questions, session.answers])

  const [openQuestionKey, setOpenQuestionKey] = useState<string | null>(() =>
    combinedQuestions[0] ? combinedQuestions[0].key : null,
  )
  const [showLiveTranscript, setShowLiveTranscript] = useState(false)
  const liveTranscriptTurns = useMemo(
    () => parseLiveTranscriptJson(session.liveTranscriptJson),
    [session.liveTranscriptJson],
  )
  const isLiveTutorSession =
    session.practiceMode === 'live_voice' &&
    (session.totalScore === null || session.totalScore === undefined) &&
    session.answers.length === 0

  const summary = useMemo(() => {
    const mainAnsweredCount = combinedQuestions.filter(
      (item) =>
        item.mainAnswer !== null &&
        item.mainAnswer.answerText.trim() !== '' &&
        item.mainAnswer.answerText.trim() !== '[Không trả lời — Nộp bài sớm]',
    ).length

    const hasPendingAnswers = session.answers.some(
      (a) => a.status === 'pending' || a.status === 'grading',
    )

    let averageScore: number | null = null
    if (!hasPendingAnswers) {
      const isFinished = session.status === 'completed' || session.status === 'timed_out'
      let totalScore = 0
      let scoredCount = 0
      combinedQuestions.forEach((item) => {
        const effectiveScore = computeEffectiveQuestionScore(item, isFinished)
        if (effectiveScore !== null) {
          totalScore += effectiveScore
          scoredCount += 1
        }
      })
      if (session.totalScore != null) {
        averageScore = session.totalScore
      } else if (scoredCount > 0) {
        averageScore = Math.round((totalScore / scoredCount) * 100) / 100
      }
    }

    const classification = hasPendingAnswers
      ? 'Đang chấm'
      : session.status === 'completed' && mainAnsweredCount === 0
        ? 'Không trả lời'
        : classifyScore(averageScore)
    return {
      mainAnsweredCount,
      totalMainQuestions: combinedQuestions.length,
      totalFollowUps: session.answers.filter((a) => a.isFollowUp).length,
      averageScore,
      classification,
    }
  }, [combinedQuestions, session.answers, session.status, session.totalScore])

  const classificationClassName =
    CLASSIFICATION_STYLES[summary.classification] ?? 'bg-[#eef5fd] text-[#0F2854]'

  return (
    <div className="space-y-3">
      <section className="overflow-hidden rounded-2xl border border-[#9EB7D2] bg-white shadow-[0_10px_28px_rgba(23,48,96,0.06)]">
        <div className="bg-[linear-gradient(118deg,#0F2854_0%,#163E74_58%,#1C4D8D_100%)] px-5 py-5 text-white">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-xs font-bold tracking-[0.08em] text-[#BDE8F5] uppercase">
                <Trophy className="size-3.5" />
                {isLiveTutorSession
                  ? 'Tổng kết buổi trò chuyện · Trợ giảng AI Live'
                  : 'Bảng điểm & nhận xét phiên luyện tập'}
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="inline-flex rounded-full border border-white/40 bg-white/15 px-2.5 py-1 text-xs font-bold">
                  {session.courseCode}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-white/40 bg-[#BDE8F5]/20 px-2.5 py-1 text-xs font-semibold text-white">
                  <Sparkles className="size-3" />
                  {session.practiceMode === 'live_voice'
                    ? 'Trợ giảng AI Live'
                    : session.practiceMode === 'full_session'
                      ? 'Luyện trọn gói'
                      : 'Luyện từng câu'}
                </span>
              </div>
              <h2 className="mt-2 text-xl leading-snug font-bold">{session.courseName}</h2>
              {!isLiveTutorSession ? (
                <p className="mt-2 text-sm text-[#d5e2f7]">
                  Đã trả lời {summary.mainAnsweredCount}/{summary.totalMainQuestions} câu chính
                  {summary.totalFollowUps > 0 ? ` · ${summary.totalFollowUps} câu hỏi phụ` : ''}
                </p>
              ) : (
                <p className="mt-2 text-sm text-[#d5e2f7]">
                  Buổi trò chuyện học tập theo môn học (không tính điểm số)
                </p>
              )}
              {session.practiceMode === 'live_voice' ? (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-[#E7F3FB]">
                  {!isLiveTutorSession && session.livePersona ? (
                    <span className="rounded-full border border-white/25 bg-white/10 px-2.5 py-0.5">
                      {getLivePersonaLabel(session.livePersona)}
                    </span>
                  ) : null}
                  {typeof session.liveDurationSeconds === 'number' ? (
                    <span className="rounded-full border border-white/25 bg-white/10 px-2.5 py-0.5 font-mono tabular-nums">
                      {Math.floor(session.liveDurationSeconds / 60)}p{' '}
                      {String(session.liveDurationSeconds % 60).padStart(2, '0')}s
                    </span>
                  ) : null}
                  {session.liveTerminationReason ? (
                    <span className="rounded-full border border-white/25 bg-white/10 px-2.5 py-0.5">
                      {getLiveTerminationReasonLabel(session.liveTerminationReason)}
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>

            {isLiveTutorSession ? (
              <div className="flex items-center gap-2 self-start rounded-2xl bg-white/10 px-4 py-3">
                {(() => {
                  const isGuardTerminated =
                    session.liveTerminationReason === 'off_topic_terminated' ||
                    session.liveTerminationReason === 'prompt_injection_terminated'
                  return (
                    <span
                      className={cn(
                        'rounded-full border px-3 py-1 text-xs font-bold',
                        isGuardTerminated || session.status === 'abandoned'
                          ? 'border-[#f3c2c8] bg-[#fdecec] text-[#b8344b]'
                          : session.status === 'completed'
                            ? 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]'
                            : 'border-[#f3ddb0] bg-[#fff8eb] text-[#8a5511]',
                      )}
                    >
                      {isGuardTerminated
                        ? 'Kết thúc sớm'
                        : session.status === 'completed'
                          ? 'Đã tổng kết'
                          : session.status === 'abandoned'
                            ? 'Đã hủy sớm'
                            : session.status === 'timed_out'
                              ? 'Hết giờ'
                              : 'Đang diễn ra'}
                    </span>
                  )
                })()}
              </div>
            ) : (
              <div className="flex items-center gap-3 self-start rounded-2xl bg-white/10 px-4 py-3">
                <div>
                  <p className="text-xs font-semibold text-[#BDE8F5]">Điểm trung bình</p>
                  <p className="text-4xl leading-none font-black tracking-[-0.04em]">
                    {formatScore(summary.averageScore)}
                    <span className="ml-1 text-sm font-semibold text-[#BDE8F5]">/10</span>
                  </p>
                </div>
                <span
                  className={cn(
                    'rounded-full border border-current/25 px-3 py-1 text-xs font-bold',
                    classificationClassName,
                  )}
                >
                  {summary.classification}
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="grid gap-1 px-5 py-3 text-sm text-[#1E3A5F] sm:grid-cols-2">
          <p>Bắt đầu: {formatDateTime(session.startedAt)}</p>
          <p>Kết thúc: {formatDateTime(session.endedAt)}</p>
        </div>
      </section>

      {isLiveTutorSession ? (() => {
        const isGuardTerminated =
          session.liveTerminationReason === 'off_topic_terminated' ||
          session.liveTerminationReason === 'prompt_injection_terminated'
        return (
          <section
            className={cn(
              'rounded-2xl border p-4',
              isGuardTerminated
                ? 'border-[#f0c5c9] bg-[#fff5f6]'
                : 'border-[#b7e4cf] bg-[#f4fbf8]',
            )}
          >
            <p
              className={cn(
                'flex items-center gap-1.5 text-xs font-bold tracking-[0.04em] uppercase',
                isGuardTerminated ? 'text-[#a43c47]' : 'text-[#14765e]',
              )}
            >
              <MessageSquareText className="size-4" aria-hidden="true" />
              {isGuardTerminated ? 'Thông báo kết thúc phiên' : 'Bản tổng kết buổi học'}
            </p>
            <p className="mt-2 text-sm leading-relaxed whitespace-pre-line text-[#0F2854]">
              {session.liveSummaryText?.trim() ||
                (session.status === 'abandoned'
                  ? 'Phiên trò chuyện đã được hủy sớm trước khi tạo bản tổng kết.'
                  : session.status === 'timed_out'
                    ? 'Phiên trò chuyện đã hết thời lượng trước khi chốt bản tổng kết.'
                    : 'Chưa có bản tổng kết cho phiên trò chuyện này.')}
            </p>
          </section>
        )
      })() : null}

      {session.practiceMode === 'live_voice' && liveTranscriptTurns.length > 0 ? (
        <section className="overflow-hidden rounded-2xl border border-[#9EB7D2] bg-white">
          <button
            type="button"
            onClick={() => setShowLiveTranscript((prev) => !prev)}
            aria-expanded={showLiveTranscript}
            className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-[#4988C4]/14"
          >
            <span className="flex items-center gap-2 text-sm font-bold text-[#0F2854]">
              <MessageSquareText className="size-4 text-[#1C4D8D]" aria-hidden="true" />
              Xem lại hội thoại 2 chiều ({liveTranscriptTurns.length} lượt)
            </span>
            <ChevronDown
              className={cn(
                'size-4 text-[#1E3A5F] transition',
                showLiveTranscript && 'rotate-180',
              )}
              aria-hidden="true"
            />
          </button>
          {showLiveTranscript ? (
            <div className="space-y-2 border-t border-[#CBD8E6] bg-[#F8FBFE] p-4">
              {liveTranscriptTurns.map((turn, idx) => (
                <div
                  key={`${turn.role}-${turn.timestampMs}-${idx}`}
                  className={cn(
                    'rounded-xl border px-3 py-2 text-sm leading-relaxed',
                    turn.role === 'student'
                      ? 'border-[#7CB0E0] bg-[#E7F3FB] text-[#0F2854]'
                      : 'border-[#CBD8E6] bg-white text-[#0F2854]',
                  )}
                >
                  <span className="text-xs font-bold text-[#1C4D8D]">
                    {turn.role === 'student'
                      ? 'Bạn'
                      : isLiveTutorSession
                        ? 'Trợ giảng AI'
                        : 'Giám khảo AI'}
                    :
                  </span>{' '}
                  <span>{turn.text}</span>
                </div>
              ))}
            </div>
          ) : null}
        </section>
      ) : null}

      <div className="space-y-2">
        {combinedQuestions.map((item) => {
          const isOpen = openQuestionKey === item.key
          const questionScore = computeEffectiveQuestionScore(
            item,
            session.status === 'completed',
          )

          return (
            <article
              key={item.key}
              className="overflow-hidden rounded-2xl border border-[#9EB7D2] bg-white"
            >
              <button
                type="button"
                onClick={() => setOpenQuestionKey(isOpen ? null : item.key)}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-[#4988C4]/14"
                aria-expanded={isOpen}
              >
                <span className="min-w-0">
                  <span className="text-xs font-bold text-[#1C4D8D]">
                    Câu {item.orderIndex}
                    {item.followUpAnswers.length > 0
                      ? ` · ${item.followUpAnswers.length} câu phụ`
                      : ''}
                    {!item.mainAnswer ? ' · Bỏ trống' : ''}
                  </span>
                  <span
                    className={cn(
                      'mt-1 block text-sm leading-relaxed font-semibold whitespace-pre-line text-[#0F2854]',
                      !isOpen && 'line-clamp-2',
                    )}
                  >
                    {item.content}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span
                    className={cn(
                      'rounded-full px-2.5 py-1 text-sm font-bold',
                      questionScore !== null
                        ? 'bg-[#4988C4]/16 text-[#1C4D8D]'
                        : 'bg-[#fff8eb] text-[#8a5511]',
                    )}
                  >
                    {questionScore !== null ? `${formatScore(questionScore, 1)}/10` : 'Chưa chấm'}
                  </span>
                  <ChevronDown
                    className={cn('size-4 text-[#1E3A5F] transition', isOpen && 'rotate-180')}
                  />
                </span>
              </button>

              {isOpen && (
                <div className="space-y-3 border-t border-[#CBD8E6] px-4 py-4">
                  {item.imageUrl?.trim() ? (
                    <div className="overflow-hidden rounded-xl border border-[#9EB7D2] bg-white p-3">
                      <QuestionImage
                        imageUrl={item.imageUrl}
                        imageAlt={item.imageAlt}
                        framed={false}
                        showCaption={false}
                        className="w-full overflow-hidden rounded-xl"
                      />
                    </div>
                  ) : null}

                  <AnswerBlock
                    label={
                      item.followUpAnswers.length > 0 &&
                      item.mainAnswer?.totalScore !== null &&
                      item.mainAnswer?.totalScore !== undefined
                        ? `Câu trả lời chính của bạn (${formatScore(item.mainAnswer.totalScore, 1)}/10)`
                        : 'Câu trả lời của bạn'
                    }
                    transcript={item.mainAnswer?.answerText}
                  />
                  <FeedbackBlock
                    feedback={
                      item.mainAnswer?.feedback ??
                      (session.status === 'completed' && !item.mainAnswer
                        ? 'Sinh viên không nộp câu trả lời cho câu hỏi này (0.0/10 điểm).'
                        : null)
                    }
                    confidenceScore={item.mainAnswer?.confidenceScore}
                    status={item.mainAnswer?.status}
                  />
                  <CriteriaBlock criteriaScores={item.mainAnswer?.criteriaScores ?? []} />

                  {item.followUpAnswers.map((fuItem, index) => {
                    const singleFuCriterion =
                      fuItem.answer.criteriaScores?.length === 1
                        ? fuItem.answer.criteriaScores[0]
                        : null
                    const showSingleCriterionScale =
                      singleFuCriterion &&
                      singleFuCriterion.maxScore &&
                      singleFuCriterion.maxScore > 0 &&
                      singleFuCriterion.maxScore < 10

                    return (
                      <div
                        key={fuItem.answer.answerId}
                        className="space-y-3 rounded-2xl border border-[#9EB7D2] bg-[#F4FBFD] p-3.5"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[#1C4D8D]">
                              Câu hỏi phụ {index + 1}
                            </p>
                            <p className="mt-1.5 text-sm leading-relaxed font-semibold whitespace-pre-line text-[#0F2854]">
                              {fuItem.promptText}
                            </p>
                          </div>
                          <span className="shrink-0 rounded-full border border-[#9EB7D2] bg-white px-2.5 py-1 text-sm font-bold text-[#1C4D8D]">
                            {fuItem.answer.totalScore !== null
                              ? showSingleCriterionScale
                                ? `${formatScore(singleFuCriterion.score, 1)}/${formatScore(singleFuCriterion.maxScore!, 1)}đ (${formatScore(fuItem.answer.totalScore, 1)}/10)`
                                : `${formatScore(fuItem.answer.totalScore, 1)}/10`
                              : 'Đang chấm'}
                          </span>
                        </div>
                        <AnswerBlock
                          label="Câu trả lời phụ"
                          transcript={fuItem.answer.answerText}
                        />
                        <FeedbackBlock
                          feedback={fuItem.answer.feedback}
                          confidenceScore={fuItem.answer.confidenceScore}
                          status={fuItem.answer.status}
                        />
                        <CriteriaBlock criteriaScores={fuItem.answer.criteriaScores} />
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
