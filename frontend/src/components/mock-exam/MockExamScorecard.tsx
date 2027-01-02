import { isLanguageCourse } from '@/lib/courseLanguage'
import { ExamResultOverview } from '@/components/common/ExamResultOverview'
import { examResultStyles } from '@/components/common/examResultStyles'
import { ds } from '@/design/system'
import { ScorecardTotal } from '@/components/common/ScorecardTotal'
import { ExamResultQuestion } from '@/components/common/ExamResultQuestion'
import { ResultQuestions } from '@/components/common/ResultQuestions'
import { StudentCriteriaTable } from '@/components/common/StudentCriteriaTable'
import { formatViDateTime } from '@/lib/formatViDateTime'
import { useMemo } from 'react'
import { AlertTriangle, Clock3, MessageSquareText } from 'lucide-react'
import type { MockSectionScore } from '@/types/mockEnglish'
import type {
  MockExamQuestionScore,
  MockExamScorecard as MockExamScorecardData,
} from '@/types/mockExam.types'

const mockSectionTabs = examResultStyles.sectionTabs +
  ' [&_[role=tab][aria-selected=false]]:rounded-t-xl [&_[role=tab][aria-selected=false]:hover]:bg-[#EAF5FF] [&_[role=tab][aria-selected=false]:hover]:shadow-[inset_0_-2px_0_#1C4D8D]'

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
  question: Pick<MockExamQuestionScore, 'feedback'>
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

function FollowUpResults({ followUps, isGradingPending }: {
  followUps: MockExamQuestionScore[]
  isGradingPending: boolean
}) {
  return (
    <>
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
    </>
  )
}

function BlueprintResults({ sections, mainQuestions, followUpsByParent, pending }: {
  sections: MockSectionScore[]
  mainQuestions: MockExamQuestionScore[]
  followUpsByParent: Map<string, MockExamQuestionScore[]>
  pending: boolean
}) {
  const byAnswer = new Map(mainQuestions.map(q => [q.answerId, q]))
  const rows = sections.flatMap((section, index) =>
    section.slots.map(slot => ({ section, sectionOrderIndex: index + 1, slot })),
  )

  return (
    <ResultQuestions
      sectionTabsClassName={mockSectionTabs}
      items={rows}
      getKey={({ slot }) => slot.slotId}
      getSection={({ section, sectionOrderIndex }) => ({
        sectionId: section.sectionId,
        sectionTitle: section.sectionTitle,
        sectionOrderIndex,
      })}
      getPoints={({ section, slot }) => pending ? null : { question: slot, section }}
    >
      {({ slot }, index, first, points) => {
        const items = slot.itemBreakdowns
        const main = byAnswer.get(items[0]?.answerId)
        const number = slot.slotOrder ?? main?.orderIndex ?? index + 1
        const cloze = slot.archetypeCode === 'ORAL_CLOZE_READ_ALOUD' || items.some(item => item.hasClozeAudio)
        const multiple = cloze || items.length > 1 || Boolean(items[0]?.questionItemId)
        const followUps = followUpsByParent.get(items[0]?.answerId) ?? followUpsByParent.get('order-' + number) ?? []
        const title = main?.title?.trim() || slot.questionTypeName
        const prompt = multiple ? '' : main?.content?.trim() || items[0]?.promptText
        // The API may join the item comments to form the slot feedback.
        const comments = new Set(items.map(item => item.feedback?.trim()).filter(Boolean))
        const extraFeedback = slot.feedback?.trim()
        const showSlotFeedback = extraFeedback && !comments.has(extraFeedback) &&
          extraFeedback !== Array.from(comments).join(' | ')

        return (
          <ExamResultQuestion
            open={first}
            number={number}
            pending={pending}
            points={points}
            formatRowScore={i => formatScore(items[i].score, 1) + '/10'}
            extra={showSlotFeedback ? <div className="px-4 pb-3"><FeedbackBlock question={{ feedback: extraFeedback }} /></div> : null}
            rows={items.map((item, i) => {
              const answer = byAnswer.get(item.answerId)
              const written = slot.archetypeCode === 'TEXT_WRITING' || item.inputModality === 'TEXT'
              const transcript = item.transcript ?? answer?.transcript ?? null
              const children = i === 0 ? followUps : followUpsByParent.get(item.answerId) ?? []
              return {
                questionTitle: title,
                questionContent: prompt || (multiple && main?.content !== items[0]?.promptText ? main?.content : null),
                questionImageUrl: answer?.imageUrl,
                questionImageDescription: answer?.imageAlt,
                questionItemId: item.questionItemId ?? item.answerId,
                questionItemOrderIndex: multiple ? i + 1 : null,
                questionItemPrompt: item.promptText || answer?.content,
                archetypeCode: written ? 'TEXT_WRITING' : cloze ? 'ORAL_CLOZE_READ_ALOUD' : null,
                writtenAnswerText: written ? transcript : null,
                studentTranscript: transcript,
                score: item.score,
                strengths: item.feedback?.trim() || answer?.feedback,
                pending: pending && (!answer || isQuestionPendingEvaluation(answer, pending)),
                criteriaScores: answer?.criteriaScores ?? [],
                after: <FollowUpResults followUps={children} isGradingPending={pending} />,
              }
            })}
          />
        )
      }}
    </ResultQuestions>
  )
}

export function MockExamScorecard({ scorecard }: { scorecard: MockExamScorecardData }) {
  const english = isLanguageCourse(scorecard.courseCode, scorecard.academicProgramCode)
  const isGradingPending =
    Boolean(scorecard.isGradingPending) || scorecard.classification === 'Đang chờ chấm điểm'
  const slotCount = scorecard.sectionBreakdowns?.reduce((count, part) => count + part.slots.length, 0)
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
      <ExamResultOverview
        title={scorecard.courseName}
        tags={(
          <>
            <span className={ds.infoChip}>{scorecard.courseCode}</span>
            {!english && scorecard.cloCode?.trim() && <span className={ds.infoChip}>{scorecard.cloCode.trim()}</span>}
            <span className="text-sm font-semibold text-[#214873]">
              {slotCount && slotCount < scorecard.totalQuestions
                  ? `${slotCount} câu · ${scorecard.answeredQuestions}/${scorecard.totalQuestions} lượt trả lời`
                  : `${scorecard.answeredQuestions}/${scorecard.totalQuestions} câu đã trả lời`} · {scorecard.durationMinutes} phút
            </span>
          </>
        )}
        score={(
          <ScorecardTotal variant="exam" label="Điểm thi thử" score={scorecard.totalScore} pending={isGradingPending} classification={displayClassification} />
        )}
      >
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm font-medium text-[#1E3A5F]">
          <p>Bắt đầu: {formatDateTime(scorecard.startedAt)}</p>
          <p>Nộp bài: {formatDateTime(scorecard.submittedAt)}</p>
        </div>
      </ExamResultOverview>
      {isGradingPending && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-[#f3ddb0] bg-[#fff8eb] p-3 text-sm leading-relaxed text-[#8a5511]"
        >
          <Clock3 className="mt-0.5 size-4 shrink-0 text-[#b45309]" />
          <span>
            Bài thi thử đã được lưu an toàn. Hệ thống chấm điểm AI đang xử lý tự động và sẽ cập nhật điểm số trong ít phút.
          </span>
        </div>
      )}
      {scorecard.isOverdue && (
        <div className="flex items-start gap-2 rounded-xl border border-[#f1c7ce] bg-[#fff5f6] p-3 text-sm leading-relaxed text-[#ae3d50]">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          Bài được nộp sau giờ cho phép. Các câu chưa trả lời được tính 0 điểm.
        </div>
      )}

      {scorecard.sectionBreakdowns?.length ? (
        <BlueprintResults
          sections={scorecard.sectionBreakdowns}
          mainQuestions={mainQuestions}
          followUpsByParent={followUpsByParent}
          pending={isGradingPending}
        />
      ) : <ResultQuestions
        sectionTabsClassName={mockSectionTabs}
        items={mainQuestions}
        questionCount={scorecard.totalQuestions}
        getPoints={question => question.maxPoints != null && question.earnedPoints != null &&
          !isQuestionPendingEvaluation(question, isGradingPending)
          ? { question: { maxPoints: question.maxPoints, earnedPoints: question.earnedPoints } }
          : null}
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
            <ExamResultQuestion
              open={first}
              number={question.orderIndex}
              points={points}
              pending={pendingMainEval}
              extra={(!english || followUps.length > 0) && (
                <p className="px-4 pb-3 text-sm font-semibold text-[#1C4D8D]">
                  {[...(english ? [] : [question.cloCode?.trim(), question.bloomLevel, difficultyLabel(question.difficulty)]),
                    followUps.length ? followUps.length + ' câu phụ' : null].filter(Boolean).join(' · ')}
                </p>
              )}
              formatRowScore={() => formatScore(question.score, 1) + '/10'}
              rows={[{
                questionTitle: question.title,
                questionContent: question.content,
                questionImageUrl: question.imageUrl,
                questionImageDescription: question.imageAlt,
                studentTranscript: question.transcript,
                score: question.score,
                strengths: question.feedback,
                pending: pendingMainEval,
                criteriaScores: question.criteriaScores,
                after: <FollowUpResults followUps={followUps} isGradingPending={isGradingPending} />,
              }]}
            />
          )
        }}
      </ResultQuestions>}
    </div>
  )
}
