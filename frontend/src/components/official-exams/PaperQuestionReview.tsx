import { useRef, useState } from 'react'
import { BookOpen, ClipboardList, FileText } from 'lucide-react'
import { StatusTabs } from '@/components/common/StatusTabs'
import { QuestionImage } from '@/components/question/QuestionImage'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import { parsePaperKeyPoints } from '@/lib/examPaperAuthoring'
import { computeSubItemScaledPoints, parseAuthoringConfig } from '@/lib/mf04V4Archetypes'
import { readPresentation } from '@/lib/paperPresentation'
import type { PaperQuestion } from '@/types/examPreparation.types'
import type { CourseClo } from '@/types/courseClo.types'
import { QuestionAudioStimulusField } from './QuestionAudioStimulusField'
import { QuestionDifficultyBadge } from './QuestionDifficultyBadge'
import { SlotGuidelinesBanner } from './SlotGuidelinesBanner'

const heading = 'flex items-center gap-2 text-base font-bold text-[#0F2854]'
const content =
  'mt-2 text-[15px] font-medium leading-relaxed whitespace-pre-wrap wrap-anywhere text-[#142B48]'
const divider = 'border-t border-[#B7CBE0] pt-4'

export function PaperQuestionReview({
  question: q,
  clo,
  english,
  points,
}: {
  question: PaperQuestion
  clo?: CourseClo
  english: boolean
  points?: number
}) {
  const [active, setActive] = useState('0')
  const prompt = useRef<HTMLElement>(null)
  const items = [...(q.items ?? [])].sort((a, b) => a.orderIndex - b.orderIndex)
  const item = items[Number(active)]
  const itemPoints =
    item && points != null ? computeSubItemScaledPoints(items, points)[Number(active)] : undefined
  const keyPoints = parsePaperKeyPoints(q.keyPoints)
  const { minWords, maxWords, prepSeconds } = parseAuthoringConfig(q.authoringConfigJson)
  const presentation = readPresentation(q.authoringConfigJson)
  const groups = presentation.groups ?? []
  const grouped =
    groups.length > 0 && groups.reduce((sum, group) => sum + group.count, 0) === items.length
  const config = [
    ['Thời gian chuẩn bị', prepSeconds != null && prepSeconds + ' giây'],
    ['Số từ tối thiểu', minWords != null && String(minWords)],
    ['Số từ tối đa', maxWords != null && String(maxWords)],
    ['Chuẩn đầu ra', !english && clo?.description],
    ['Bloom mục tiêu', !english && clo?.bloomLevel],
    ['Vai sinh viên', presentation.studentRole],
    ['Vai giám khảo AI', presentation.examinerRole],
    ['Gợi ý', presentation.cues?.join('\n')],
    ['Nhóm câu hỏi', grouped && groups.map((g) => g.label + ' (' + g.count + ' ý)').join(' · ')],
  ].filter((entry): entry is [string, string] => Boolean(entry[1]))
  const hasNotes =
    q.sectionScoringRuleNotes ||
    q.sectionAuthoringGuidelineNotes ||
    q.slotScoringRuleNotes ||
    q.slotAuthoringGuidelineNotes
  const answer = item?.expectedAnswer || q.sampleAnswer
  const criteria = [...q.criteria].sort((a, b) => a.orderIndex - b.orderIndex)
  const rubricTotal = criteria.reduce((sum, criterion) => sum + criterion.maxScore, 0)
  return (
    <>
      <section>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className={heading}>
            <BookOpen className="size-4 text-[#1C4D8D]" />
            Câu hỏi
          </h3>
          {points != null && (
            <span className={ds.successChip}>
              {item && 'Tổng '}
              {points.toFixed(2)} đ
            </span>
          )}
          {q.imageUrl && (
            <div className="ml-auto">
              <QuestionImage
                imageUrl={q.imageUrl}
                imageAlt={q.imageDescription}
                triggerLabel="Xem ảnh"
              />
            </div>
          )}
        </div>
        {q.title?.trim() && q.title.trim() !== q.content?.trim() && (
          <h4 className="mt-2 text-base font-bold wrap-anywhere">{q.title}</h4>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs font-medium text-[#1E3A5F] empty:hidden">
          {!english && <QuestionDifficultyBadge difficulty={q.difficulty} />}
          {[q.questionTypeName, !english && q.bloomLevel, !english && clo?.cloCode]
            .filter(Boolean)
            .join(' · ')}
        </div>
        <p className={content}>{q.content}</p>
        {q.audioObjectKey && (
          <QuestionAudioStimulusField
            compact
            readOnly
            questionId={q.questionId}
            audioObjectKey={q.audioObjectKey}
          />
        )}
      </section>
      {items.length > 1 && (
        <div className="sticky top-[var(--paper-nav-height)] z-10 border-y border-[#9EB7D2] bg-white py-2">
          <StatusTabs
            variant="pills"
            label="Các ý của câu hỏi"
            value={active}
            options={items.map((part, index) => ({
              value: String(index),
              label: 'Ý ' + part.orderIndex,
            }))}
            onChange={(value) => {
              setActive(value)
              const target = prompt.current
              const bar = target?.previousElementSibling
              if (
                target &&
                bar &&
                target.getBoundingClientRect().top < bar.getBoundingClientRect().bottom
              ) {
                target.scrollIntoView?.({ block: 'start' })
              }
            }}
          />
        </div>
      )}
      {item && (
        <section ref={prompt} className="scroll-mt-[calc(var(--paper-nav-height)+5rem)]">
          <div className="flex items-start justify-between gap-2">
            <p className="min-w-0 text-[15px] leading-relaxed font-semibold wrap-anywhere whitespace-pre-wrap">
              {item.promptText}
            </p>
            {itemPoints != null && (
              <span className={cn(ds.successChip, 'shrink-0')}>{itemPoints.toFixed(2)} đ</span>
            )}
          </div>
          {item.promptTtsAudioKey && (
            <QuestionAudioStimulusField
              key={item.id}
              compact
              readOnly
              questionId={q.questionId}
              itemId={item.id}
              audioObjectKey={item.promptTtsAudioKey}
            />
          )}
          {item.scoringNotes && (
            <p className="mt-2 rounded-xl bg-[#EFF6FF] px-3 py-2 text-sm wrap-anywhere whitespace-pre-wrap">
              <strong>Hướng dẫn chấm bổ sung · </strong>
              {item.scoringNotes}
            </p>
          )}
        </section>
      )}
      <section className={divider}>
        <h3 className={heading}>
          <FileText className="size-4 text-[#1C4D8D]" />
          Câu trả lời mẫu
        </h3>
        <p className={content}>{answer || 'Chưa có câu trả lời mẫu.'}</p>
        {item?.expectedAnswer && q.sampleAnswer && q.sampleAnswer !== answer && (
          <details className="mt-2 text-sm">
            <summary className="cursor-pointer font-semibold text-[#1C4D8D]">Đáp án chung</summary>
            <p className={content}>{q.sampleAnswer}</p>
          </details>
        )}
        {keyPoints.length > 0 && (
          <p className="mt-2 text-sm wrap-anywhere whitespace-pre-wrap">
            <strong>Ý chính · </strong>
            {keyPoints.join(' · ')}
          </p>
        )}
      </section>
      <section className={divider}>
        <h3 className={heading}>
          <ClipboardList className="size-4 text-[#1C4D8D]" />
          Barem Rubric
        </h3>
        {q.rubricName && <p className="mt-1 text-sm font-semibold wrap-anywhere">{q.rubricName}</p>}
        {q.rubricDescription && <p className="mt-1 text-sm wrap-anywhere">{q.rubricDescription}</p>}
        {criteria.length ? (
          <div className="mt-3 overflow-hidden rounded-xl border border-[#9EB7D2]">
            <table className="w-full table-fixed text-left text-sm">
              <thead className="bg-[#E7F3FB] text-xs">
                <tr>
                  <th className="px-3 py-2">Tiêu chí chấm{item && ' chung'}</th>
                  <th className="w-24 px-3 py-2">Điểm</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#B7CBE0]">
                {criteria.map((c) => (
                  <tr key={c.orderIndex} className="border-t border-[#B7CBE0] align-top">
                    <td className="px-3 py-2 wrap-anywhere">
                      <strong>{c.name}</strong>
                      {c.description && (
                        <p className="mt-0.5 text-xs leading-relaxed whitespace-pre-wrap text-[#1E3A5F]">
                          {c.description}
                        </p>
                      )}
                    </td>
                    <td className="px-3 py-2 font-bold text-[#1C4D8D] tabular-nums">
                      {(points != null && rubricTotal > 0
                        ? (points * c.maxScore) / rubricTotal
                        : c.maxScore
                      ).toFixed(2)}{' '}
                      đ
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-2 text-sm">Chưa có tiêu chí chấm.</p>
        )}
      </section>
      {(config.length > 0 || hasNotes) && (
        <details className={divider}>
          <summary className="cursor-pointer text-sm font-bold text-[#1C4D8D]">
            Thông tin cấu hình câu hỏi
          </summary>
          <div className="mt-3 space-y-2 text-sm">
            {config.map(([label, value]) => (
              <p key={label} className="wrap-anywhere whitespace-pre-wrap">
                <strong>{label} · </strong>
                {value}
              </p>
            ))}
            <SlotGuidelinesBanner {...q} />
          </div>
        </details>
      )}
    </>
  )
}
