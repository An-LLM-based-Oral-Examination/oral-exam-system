import type { PaperQuestion } from '@/types/examPreparation.types'
import { readPresentation } from '@/lib/paperPresentation'
import { QuestionAudioStimulusField } from './QuestionAudioStimulusField'

export function PaperPresentationReview({
  question,
}: {
  question: Pick<PaperQuestion, 'questionId' | 'items' | 'authoringConfigJson' | 'audioObjectKey'>
}) {
  const card = readPresentation(question.authoringConfigJson)
  const items = [...(question.items ?? [])].sort((a, b) => a.orderIndex - b.orderIndex)
  const clips = items.filter((item) => item.promptTtsAudioKey)
  const groups = card.groups ?? []
  const grouped =
    groups.length > 0 && groups.reduce((total, group) => total + group.count, 0) === items.length
  const hasRoles = card.studentRole || card.examinerRole || card.cues?.length
  if (!grouped && !hasRoles && !question.audioObjectKey && !clips.length) return null
  return (
    <section
      aria-label="Học liệu và cấu hình câu hỏi"
      className="space-y-3 rounded-2xl border border-[#9EB7D2] bg-[#F4FAFF] p-4 text-sm text-[#0F2854]"
    >
      {hasRoles && (
        <>
          <dl className="grid gap-3 sm:grid-cols-2">
            <div>
              <dt>Vai sinh viên</dt>
              <dd className="font-bold">{card.studentRole || '—'}</dd>
            </div>
            <div>
              <dt>Vai giám khảo AI</dt>
              <dd className="font-bold">{card.examinerRole || '—'}</dd>
            </div>
          </dl>
          {!!card.cues?.length && (
            <ul className="list-disc pl-5">
              {card.cues.map((cue, index) => (
                <li key={index}>{cue}</li>
              ))}
            </ul>
          )}
        </>
      )}
      {grouped &&
        groups.map((group, index) => {
          const start = groups.slice(0, index).reduce((n, g) => n + g.count, 0)
          return (
            <p key={index}>
              <strong>{group.label}</strong> · Câu {start + 1}
              {group.count > 1 && '–' + (start + group.count)} · Trọng số{' '}
              {items
                .slice(start, start + group.count)
                .map((item) => item.internalWeight)
                .join(' / ')}
            </p>
          )
        })}
      {question.audioObjectKey && (
        <QuestionAudioStimulusField
          questionId={question.questionId}
          audioObjectKey={question.audioObjectKey}
          readOnly
        />
      )}
      {clips.map((item) => (
        <div key={item.id}>
          <strong>Câu {item.orderIndex}</strong>
          <QuestionAudioStimulusField
            questionId={question.questionId}
            itemId={item.id}
            audioObjectKey={item.promptTtsAudioKey}
            readOnly
            required
          />
        </div>
      ))}
    </section>
  )
}
