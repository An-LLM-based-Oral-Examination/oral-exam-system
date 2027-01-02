import { StudentRoleplayConversation } from '@/pages/student/StudentRoleplayConversation'
import { RoleplayPrompt } from '@/components/question/RoleplayPrompt'
import { ExamPrompt } from '@/components/question/ExamPrompt'
import { groupLabel } from '@/lib/paperPresentation'
import { ItemGroupLabel } from '@/components/question/ItemGroupLabel'
import { countWords } from '@/lib/mf04V4Archetypes'
import { QuestionImage } from '@/components/question/QuestionImage'
import { ChevronDown, MessageSquareText } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { ds } from '@/design/system'
import type { StudentOfficialExamQuestionScorecard } from '@/types/officialExam.types'
import { StudentCriteriaTable } from './StudentCriteriaTable'

type ResultRow = Partial<Omit<StudentOfficialExamQuestionScorecard, 'criteriaScores'>> &
  Pick<StudentOfficialExamQuestionScorecard, 'score' | 'studentTranscript'> & {
    criteriaScores: ComponentProps<typeof StudentCriteriaTable>['rows']
    followUpLabel?: string
    pending?: boolean
    recording?: ReactNode
    after?: ReactNode
  }

export function ExamResultQuestion({ number, open, rows, points, formatRowScore, pending, extra }: {
  number: number
  open: boolean
  rows: ResultRow[]
  points?: ReactNode
  formatRowScore: (index: number) => string
  pending?: boolean
  extra?: ReactNode
}) {
  const first = rows[0]
  if (!first) return null
  const subItemCount = rows.filter(row => row.questionItemOrderIndex != null).length
  const hasSubItems = subItemCount > 0
  const content = rows.map(row => row.questionContent?.trim()).find(Boolean)
  const image = rows.find(row => row.questionImageUrl?.trim())
  const roleplay = first.archetypeCode === 'AI_ROLEPLAY'
  const title = first.questionTitle?.trim()
  return (
    <details open={open} className="group overflow-hidden rounded-2xl border border-[#91B5D9] bg-white shadow-sm">
      <summary className="flex cursor-pointer list-none items-center gap-2 bg-[#DCEFFB] px-4 py-3 transition-colors hover:bg-[#CDE6F8] [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1 break-words text-base font-bold text-[#0F2854]">
          Câu {number}{title && title !== content ? ' · ' + title : ''}
        </span>
        {roleplay && <span className={ds.infoChip}>Nhập vai</span>}
        {hasSubItems && <span className={ds.infoChip}>{subItemCount} {first.archetypeCode === 'ORAL_CLOZE_READ_ALOUD' ? 'từ' : 'ý'}</span>}
        {pending ? <span className="text-sm font-bold text-amber-800">Đang chấm</span> : points ?? (!hasSubItems && (
          <span className="shrink-0 text-sm font-bold tabular-nums text-[#1C4D8D]">
            {first.score.toFixed(1)}/10
          </span>
        ))}
        <ChevronDown className="size-4 shrink-0 text-[#1C4D8D] group-open:rotate-180" aria-hidden="true" />
      </summary>
      {(content || image || (roleplay && first.reviewConfigJson)) && (
        <div className="flex flex-wrap items-start gap-2.5 border-t border-[#9EB7D2] px-4 pt-3.5 pb-3">
          {roleplay ? (
            <div className="min-w-0 flex-[1_1_16rem]">
              <RoleplayPrompt studentView text={content} config={first.reviewConfigJson} />
            </div>
          ) : content && (
            <div className="min-w-0 flex-[1_1_16rem]">
              {hasSubItems && (
                <p className="mb-1 text-xs font-bold text-[#1C4D8D]">Ngữ liệu / Đề bài gốc</p>
              )}
              <p className="whitespace-pre-wrap break-words text-[17px] leading-relaxed font-semibold text-[#0F2854]"><ExamPrompt type={first.archetypeCode} config={first.reviewConfigJson} text={content} /></p>
            </div>
          )}
          {image && (
            <QuestionImage
              imageUrl={image.questionImageUrl}
              imageAlt={image.questionImageDescription}
              triggerLabel="Xem ảnh"
            />
          )}
        </div>
      )}
      {extra}
      {rows.map((question, idx) => {
        const isWritten = question.archetypeCode === 'TEXT_WRITING' || question.gradingMode === 'TEXT_RUBRIC' || Boolean(question.writtenAnswerText?.trim())
        const writtenText = question.writtenAnswerText?.trim() ?? ''
        const hasAnswer = isWritten ? writtenText : question.studentTranscript?.trim()
        const isUnanswered = !pending && !hasAnswer && !question.roleplayTurns?.some(turn => turn.transcript?.trim()) && question.score === 0 && question.criteriaScores.length === 0
        const group = groupLabel(question.reviewConfigJson, question.questionItemOrderIndex)
        const prompt = question.questionItemPrompt?.trim()
        const isWord = question.archetypeCode === 'ORAL_CLOZE_READ_ALOUD'
        const itemLabel = question.followUpLabel ?? (question.questionItemOrderIndex != null
          ? (isWord ? 'Từ ' : 'Ý ') + question.questionItemOrderIndex
          : undefined)
        return (
          <div
            key={question.submissionId ?? question.questionItemId ?? idx}
            role={itemLabel ? 'group' : undefined}
            aria-label={itemLabel}
            className={cn(
              'space-y-3 px-4 pb-4',
              itemLabel ? 'border-t border-[#92B5DA]' : (roleplay || !(content || image)) && 'border-t border-[#B8CEE5] pt-3',
            )}
          >
            {itemLabel && (
              <div className="-mx-4 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 border-b border-[#C6DBF1] bg-[#EFF5FD] px-4 py-2.5 sm:flex-nowrap">
                <span className="shrink-0 rounded-lg bg-[#1C4D8D] px-2.5 py-1 text-sm font-bold text-white">{itemLabel}</span>
                {prompt && prompt !== content ? (
                  <p className="order-last min-w-0 w-full whitespace-pre-wrap break-words text-base leading-relaxed font-semibold text-[#0F2854] sm:order-none sm:flex-1">
                    {prompt}<ItemGroupLabel label={group} />
                  </p>
                ) : <ItemGroupLabel label={group} />}
                {!pending && !question.pending && (rows.length > 1 || !points) && (
                  <span className="ml-auto shrink-0 rounded-full border border-[#8DCCB3] bg-[#E1F8EE] px-2.5 py-1 text-sm font-bold tabular-nums text-[#086047]">
                    {formatRowScore(idx)}
                  </span>
                )}
              </div>
            )}
            <div>
              {question.recording}
              {roleplay && !question.followUpLabel ? <StudentRoleplayConversation question={question} /> : isWord ? (
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="text-sm font-bold text-[#164981]">Từ nhận dạng được</span>
                  <span className="break-words text-base font-semibold text-[#142D4F]">{hasAnswer || 'Chưa nhận dạng được từ này.'}</span>
                </div>
              ) : (
                <>
                  <p className="text-sm font-bold text-[#164981]">
                    {isWritten ? 'Bài viết của bạn' : 'Câu trả lời của bạn:'}
                  </p>
                  {isWritten && writtenText && <span className="text-xs font-semibold text-[#526D8F]">{countWords(writtenText)} từ</span>}
                  <p className="mt-1.5 whitespace-pre-wrap break-words rounded-xl bg-[#EAF3FF] px-3 py-2.5 text-base font-medium leading-relaxed text-[#162D48]">
                    {hasAnswer || (isUnanswered ? 'Thí sinh không có câu trả lời cho câu hỏi này (0.00 điểm).' : 'Không ghi nhận nội dung trả lời cho câu hỏi này.')}
                  </p>
                </>
              )}
              {!!question.pronunciationHints?.length && (
                <details className="mt-2 rounded-xl border border-[#B7CBE0] bg-[#F4FAFF] px-3 py-2 text-sm">
                  <summary className="cursor-pointer font-semibold text-[#1C4D8D]">Gợi ý luyện phát âm</summary>
                  {question.pronunciationHints.map(hint => <p key={hint} className="mt-1">{hint}</p>)}
                </details>
              )}
            </div>

            {question.pending ? <p className="text-sm font-semibold text-amber-800">Đang chờ hệ thống chấm điểm tự động</p> : (question.strengths?.trim() || question.weaknesses?.trim() || question.improvementSuggestions?.trim() || question.lecturerOverrideReason?.trim()) && (
              <div className="space-y-1.5 border-t border-[#B8CEE5] pt-3 text-[15px] leading-relaxed whitespace-pre-line text-[#182F4B]">
                <p className="flex items-center gap-1.5 font-bold text-[#086047]">
                  <MessageSquareText className="size-4" />
                  Nhận xét
                </p>
                {question.strengths?.trim() && <p>{question.strengths}</p>}
                {question.weaknesses?.trim() && <p><strong>Cần cải thiện · </strong>{question.weaknesses}</p>}
                {question.improvementSuggestions?.trim() && <p><strong>Gợi ý · </strong>{question.improvementSuggestions}</p>}
              </div>
            )}

            {!question.pending && <StudentCriteriaTable rows={question.criteriaScores} />}
            {question.after}
          </div>
        )
      })}
    </details>
  )
}
