import { WordRecording } from '@/components/common/ClozeWord'
import { BookOpen } from 'lucide-react'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { StatusTabs } from '@/components/common/StatusTabs'
import { ExamPrompt } from '@/components/question/ExamPrompt'
import { WritingWordCounter } from '@/components/WritingWordCounter'
import type { InClassQuestionAnswer } from '@/types/inClassShift.types'
import { ConfidenceBadge } from './ConfidenceBadge'
import { QuestionScores } from './ReviewAnswer'

type ReviewProps = {
  answers: InClassQuestionAnswer[]
  active: InClassQuestionAnswer
  select: (index: number) => void
}

export function InClassReviewTabs({ answers, active, select }: ReviewProps) {
  const grouped = answers.every((a) => a.partOrder != null)
  const parts = grouped ? [...new Set(answers.map((a) => a.partOrder))] : []
  const questions = answers.filter(
    (a, i) =>
      (!grouped || a.partOrder === active.partOrder) &&
      answers.findIndex((b) => b.questionId === a.questionId) === i,
  )
  return (
    <div className="min-w-0 shrink-0 border-b border-[#9EB7D2] bg-white px-4 pt-2 sm:px-5">
      {parts.length > 1 ? (
        <FilterDropMenu
          label="Phần thi"
          className="mb-2 w-full"
          buttonClassName="font-semibold"
          value={String(active.partOrder)}
          wrapOptions
          options={parts.map((order) => ({
            value: String(order),
            label: answers.find((a) => a.partOrder === order)?.partTitle || `Phần ${order}`,
          }))}
          onChange={(value) => select(answers.findIndex((a) => String(a.partOrder) === value))}
        />
      ) : (
        grouped &&
        active.partTitle && <p className="font-bold text-[#1C4D8D]">{active.partTitle}</p>
      )}
      <div className="overflow-x-auto">
        <StatusTabs
          label="Các câu trong bài làm"
          className="min-w-max flex-nowrap"
          value={active.questionId}
          options={questions.map((q, index) => {
            const scores = answers.flatMap((a) =>
              a.questionId === q.questionId && a.aiConfidenceScore != null
                ? [a.aiConfidenceScore]
                : [],
            )
            return {
              value: q.questionId,
              label: (
                <>
                  Câu {q.mainOrderIndex ?? index + 1}
                  {scores.length > 0 && <ConfidenceBadge score={Math.min(...scores)} />}
                </>
              ),
            }
          })}
          onChange={(id) => select(answers.findIndex((a) => a.questionId === id))}
        />
      </div>
    </div>
  )
}

export function InClassReviewAnswer({
  answers,
  active,
  select,
  status,
  label,
}: ReviewProps & {
  status: { label: string; className: string }
  label: string
}) {
  const items = answers.filter((a) => a.questionId === active.questionId)
  const main = items.find((a) => !a.isFollowUp) ?? active
  const hasFollowUps = items.some((a) => a.isFollowUp)
  const text = active.transcript?.trim()
  return (
    <div className="space-y-4 text-[15px] leading-relaxed wrap-anywhere text-[#0F2854]">
      <section>
        <h3 className="flex flex-wrap items-center gap-2 text-base font-bold">
          <BookOpen className="size-4 text-[#1C4D8D]" /> Câu hỏi
          <span className="text-sm font-semibold text-[#526D8F]">
            {main.questionTypeName || main.title}
          </span>
        </h3>
        {main.questionTypeName && main.title && main.title !== main.questionTypeName && (
          <p className="mt-1 text-sm text-[#526D8F]">{main.title}</p>
        )}
        <div className="mt-2 font-semibold whitespace-pre-wrap">
          <ExamPrompt
            type={main.archetypeCode}
            config={main.authoringConfigJson}
            text={main.content?.trim() || 'Không có nội dung đề bài.'}
          />
        </div>
        {active.audioPreviewUrl && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-[#B7CBE0] bg-[#F4FBFD] p-3">
            <strong>Nghe đề bài</strong>
            <audio
              controls
              preload="none"
              aria-label="Nghe đề bài"
              src={active.audioPreviewUrl}
              className="h-10 min-w-0 flex-[1_1_16rem]"
            />
          </div>
        )}
      </section>
      {items.length > 1 && (
        <div className="sticky top-0 z-10 overflow-x-auto border-y border-[#9EB7D2] bg-white py-2">
          <StatusTabs
            label="Các ý trong câu hỏi"
            variant="pills"
            value={active.answerId}
            className="min-w-max flex-nowrap"
            options={items.map((a, i) => ({
              value: a.answerId,
              label: (
                <>
                  {a.isFollowUp
                    ? `Phụ #${a.followUpIndex || 1}`
                    : hasFollowUps
                      ? 'Câu chính'
                      : `Ý ${a.questionItemOrderIndex ?? i + 1}`}
                  {a.aiConfidenceScore != null && <ConfidenceBadge score={a.aiConfidenceScore} />}
                </>
              ),
            }))}
            onChange={(id) => select(answers.findIndex((a) => a.answerId === id))}
          />
        </div>
      )}
      {active.isFollowUp && (
        <section className="rounded-xl border border-[#ADCDEE] bg-[#EFF7FF] p-3">
          <h3 className="text-sm font-bold text-[#1C4D8D]">
            Câu hỏi phụ AI #{active.followUpIndex || 1}
          </h3>
          <p className="mt-1 whitespace-pre-wrap">
            {active.followUpPrompt?.trim() ||
              active.content?.trim() ||
              'Không có nội dung câu hỏi phụ.'}
          </p>
        </section>
      )}
      {active.hasClozeAudio && <WordRecording key={active.answerId} kind="class" id={active.answerId} />}
      {!active.isFollowUp && active.questionItemPromptText && (
        <p className="font-bold">{active.questionItemPromptText}</p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-sm">Điểm riêng · {label}</strong>
        <span className={`rounded-full border px-2 py-0.5 text-xs font-bold ${status.className}`}>
          {status.label}
        </span>
      </div>
      <QuestionScores
        activeMaxPoints={10}
        activeAiScore={active.aiScore ?? null}
        activeFinalScore={active.lecturerScore ?? null}
        showFinal={active.lecturerScore != null}
      />
      <section>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-base font-bold">Câu trả lời</h3>
          {active.inputModality && (
            <span className="text-sm text-[#526D8F]">
              {active.inputModality === 'VOICE' ? 'Giọng nói (Voice)' : 'Văn bản (Text)'}
            </span>
          )}
          {active.archetypeCode === 'TEXT_WRITING' && (
            <WritingWordCounter text={text || ''} config={active.authoringConfigJson} />
          )}
        </div>
        <p className="mt-2 whitespace-pre-wrap">{text || 'Sinh viên không trả lời.'}</p>
      </section>
      {text && (
        <section className="rounded-xl border border-[#bcebdc] bg-[#effbf6] p-4 text-[#176f58]">
          <h3 className="font-bold">Nhận xét của AI</h3>
          <p className="mt-2 whitespace-pre-wrap">
            {active.aiFeedback?.trim() || 'AI chưa trả nhận xét.'}
          </p>
        </section>
      )}
      {active.lecturerComment && (
        <p className="whitespace-pre-wrap">
          <strong>Nhận xét giảng viên. </strong>
          {active.lecturerComment}
        </p>
      )}
    </div>
  )
}
