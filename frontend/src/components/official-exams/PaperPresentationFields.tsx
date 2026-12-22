import { RequiredMark } from '@/components/common/RequiredMark'
import { readPresentation, mergePresentation } from '@/lib/paperPresentation'
import { slotRequiresAudio, type QuestionSlot } from '@/lib/examPaperAuthoring'
import { normalizeQuestionArchetype } from '@/lib/mf04V4Archetypes'
import type { QuestionArchetype } from '@/types/mf04V3.types'

type Props = {
  slot?: QuestionSlot
  archetypeCode?: string | null
  authoringConfigJson?: string | null
  roleplayRules?: QuestionSlot['roleplayRules'] | null
  requiresAudio?: boolean
  disabled: boolean
  error?: string
  onChange: (json: string) => void
}
const field =
  'mt-1 w-full rounded-xl border border-[#4988C4] bg-white px-3 py-2 text-sm text-[#0F2854]'
export function PaperPresentationFields({
  slot,
  archetypeCode,
  authoringConfigJson,
  roleplayRules,
  requiresAudio,
  disabled,
  error,
  onChange,
}: Props) {
  const raw = slot ? slot.question.authoringConfigJson : authoringConfigJson ?? ''
  const card = readPresentation(raw)
  const update = (changes: Partial<typeof card>) => onChange(mergePresentation(raw, changes))
  const roles = slot ? slot.roleplayRules : roleplayRules
  const archetype: QuestionArchetype = normalizeQuestionArchetype(
    archetypeCode ?? slot?.archetypeCode ?? slot?.question.archetypeCode,
  )
  const hasAudio = slot ? slotRequiresAudio(slot) : Boolean(requiresAudio)
  if (archetype === 'STIMULUS_MULTI_ORAL' && !hasAudio)
    return (
      <label className="block text-sm font-semibold">
        Dạng bài đọc
        <select
          disabled={disabled}
          className={field}
          value={card.textFormat ?? 'passage'}
          onChange={(e) => update({ textFormat: e.target.value })}
        >
          <option value="passage">Đoạn văn</option>
          <option value="dialogue">Hội thoại</option>
        </select>
        {card.textFormat === 'dialogue' && (
          <span className="text-xs font-normal">Mỗi lượt một dòng, ví dụ Linh: Good morning!</span>
        )}
      </label>
    )
  if (archetype !== 'AI_ROLEPLAY' && !roles) return null
  return (
    <fieldset
      disabled={disabled}
      className="space-y-3 rounded-xl border border-[#bed6ee] bg-[#f4faff] p-4 text-sm font-semibold text-[#0F2854]"
    >
      <legend className="px-2">Thẻ tình huống · Hiển thị cho sinh viên</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          Vai sinh viên{roles && <RequiredMark />}
          <input
            className={field}
            maxLength={150}
            required={!!roles}
            value={card.studentRole ?? ''}
            onChange={(e) => update({ studentRole: e.target.value })}
          />
        </label>
        <label>
          Vai giám khảo AI{roles && <RequiredMark />}
          <input
            className={field}
            maxLength={150}
            required={!!roles}
            value={card.examinerRole ?? ''}
            onChange={(e) => update({ examinerRole: e.target.value })}
          />
        </label>
      </div>
      <label className="block">
        Gợi ý hội thoại{roles && roles.minCues > 0 && <RequiredMark />} · Mỗi dòng một ý{' '}
        {roles && '(' + roles.minCues + '–' + roles.maxCues + ' ý)'}
        <textarea
          className={field}
          rows={4}
          value={card.cues?.join('\n') ?? ''}
          onChange={(e) => update({ cues: e.target.value.split('\n') })}
        />
      </label>
      {error && (
        <p role="alert" className="text-rose-700">
          {error}
        </p>
      )}
    </fieldset>
  )
}
