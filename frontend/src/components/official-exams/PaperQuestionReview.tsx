import { ItemGroupLabel } from '@/components/question/ItemGroupLabel'
import { ExamPrompt } from '@/components/question/ExamPrompt'
import { useRef, useState } from 'react'
import { BookOpen, ClipboardList, FileText } from 'lucide-react'
import { StatusTabs } from '@/components/common/StatusTabs'
import { QuestionImage } from '@/components/question/QuestionImage'
import { PaperTabPoints } from './PaperTabPoints'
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

function localPreview(key: string) {
  return import.meta.env.DEV && key.startsWith(window.location.origin + '/')
    ? key
    : undefined
}

export function PaperQuestionReview({
  question: q,
  source,
  clo,
  english,
  points,
}: {
  question: PaperQuestion
  source?: PaperQuestion
  clo?: CourseClo
  english: boolean
  points?: number
}) {
  const [active, setActive] = useState('0')
  const prompt = useRef<HTMLElement>(null)
  const items = [...(q.items ?? [])].sort((a, b) => a.orderIndex - b.orderIndex)
  const item = items[Number(active)]
  const itemPoints = points != null ? computeSubItemScaledPoints(items, points) : []
  const keyPoints = parsePaperKeyPoints(q.keyPoints)
  const { minWords, maxWords, prepSeconds } = parseAuthoringConfig(q.authoringConfigJson)
  const presentation = readPresentation(q.authoringConfigJson)
  const groups = presentation.groups ?? []
  const grouped =
    groups.length > 0 && groups.reduce((sum, group) => sum + group.count, 0) === items.length
  const isCloze = q.archetypeCode === 'ORAL_CLOZE_READ_ALOUD'
  const isRoleplay = q.archetypeCode === 'AI_ROLEPLAY'
  const isWriting = q.archetypeCode === 'TEXT_WRITING'
  const groupLabels = grouped ? groups.flatMap(group => Array<string>(group.count).fill(group.label)) : []
  const config = [
    ['Thời gian chuẩn bị', prepSeconds != null && prepSeconds + ' giây'],
    ['Số từ tối thiểu', !isWriting && minWords != null && String(minWords)],
    ['Số từ tối đa', !isWriting && maxWords != null && String(maxWords)],
    ['Chuẩn đầu ra', !english && clo?.description],
    ['Bloom mục tiêu', !english && clo?.bloomLevel],
    ['Vai sinh viên', !isRoleplay && presentation.studentRole],
    ['Vai giám khảo AI', !isRoleplay && presentation.examinerRole],
    ['Gợi ý', !isRoleplay && presentation.cues?.join('\n')],
    ['Nhóm câu hỏi', grouped && groups.map((g) => g.label + ' (' + g.count + ' ý)').join(' · ')],
  ].filter((entry): entry is [string, string] => Boolean(entry[1]))
  const hasNotes =
    q.sectionScoringRuleNotes ||
    q.sectionAuthoringGuidelineNotes ||
    q.slotScoringRuleNotes ||
    q.slotAuthoringGuidelineNotes
  const commonAnswer = q.sampleAnswer?.trim()
  const answer = item ? item.expectedAnswer?.trim() : commonAnswer
  const criteria = [...q.criteria].sort((a, b) => a.orderIndex - b.orderIndex)
  const rubricTotal = criteria.reduce((sum, criterion) => sum + criterion.maxScore, 0)
  return (
    <>
      <section>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className={heading}>
            <BookOpen className="size-4 text-[#1C4D8D]" />
            {isRoleplay ? 'Câu hỏi nhập vai' : 'Câu hỏi'}
          </h3>
          {q.questionTypeName?.trim() && (
            <span
              className="min-w-0 max-w-full truncate border-l border-[#B7CBE0] pl-2 text-sm font-medium text-[#365579]"
              title={q.questionTypeName}
            >
              {q.questionTypeName}
            </span>
          )}
          {!english && (
            <>
              <QuestionDifficultyBadge difficulty={q.difficulty} />
              <span className="text-sm font-medium text-[#365579] empty:hidden">
                {[q.bloomLevel, clo?.cloCode].filter(Boolean).join(' · ')}
              </span>
            </>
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
        <div className={content}><ExamPrompt type={q.archetypeCode} text={q.content} config={q.authoringConfigJson} /></div>
        {source && (
          <details className="mt-2 rounded-xl border border-[#B7CBE0] bg-[#F4FAFF] px-3 py-2 text-sm">
            <summary className="cursor-pointer font-semibold text-[#1C4D8D]">Xem đề bài nguồn · Câu {source.orderIndex}</summary>
            <p className={content}>{source.content}</p>
          </details>
        )}
        {q.audioObjectKey && (
          <QuestionAudioStimulusField
            compact
            readOnly
            questionId={q.questionId}
            audioObjectKey={q.audioObjectKey}
            initialPreviewUrl={localPreview(q.audioObjectKey)}
          />
        )}
        {items.length > 0 && (commonAnswer || keyPoints.length > 0) && (
          <details key={q.questionId} className="mt-3 rounded-xl border border-[#B7CBE0] bg-[#F4FAFF] px-3 py-2 text-sm">
            <summary className="cursor-pointer font-semibold text-[#1C4D8D]">
              Đáp án tham khảo chung
            </summary>
            {commonAnswer && <p className={content}>{commonAnswer}</p>}
            {keyPoints.length > 0 && (
              <div className="mt-2 text-[#142B48]">
                <strong>Ý chính</strong>
                <ul className="mt-1 list-disc space-y-1 pl-5 wrap-anywhere">
                  {keyPoints.map((point, index) => <li key={index}>{point}</li>)}
                </ul>
              </div>
            )}
          </details>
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
              label: (
                <span className="inline-flex items-center whitespace-nowrap">
                  {isCloze ? 'Từ' : 'Ý'} {part.orderIndex}
                  <PaperTabPoints points={itemPoints[index]} onDark={active === String(index)} />
                </span>
              ),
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
          <p className="min-w-0 text-[15px] leading-relaxed font-semibold wrap-anywhere whitespace-pre-wrap">
            {item.promptText}<ItemGroupLabel label={groupLabels[Number(active)]} />
          </p>
          {item.promptTtsAudioKey && (
            <QuestionAudioStimulusField
              key={item.id}
              compact
              readOnly
              questionId={q.questionId}
              itemId={item.id}
              audioObjectKey={item.promptTtsAudioKey}
              initialPreviewUrl={localPreview(item.promptTtsAudioKey)}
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
        <p className={content}>{answer || (item ? 'Chưa có đáp án riêng cho ý này.' : 'Chưa có câu trả lời mẫu.')}</p>
        {!item && keyPoints.length > 0 && (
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
                      {!!c.bandDescriptors?.length && (
                        <details className="mt-1 text-xs leading-5">
                          <summary className="cursor-pointer font-semibold text-[#1C4D8D]">Mô tả mức Band ({c.bandDescriptors.length})</summary>
                          {c.bandDescriptors.map(b => <p key={b.band}><strong>{b.band} · </strong>{b.descriptor}</p>)}
                        </details>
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
