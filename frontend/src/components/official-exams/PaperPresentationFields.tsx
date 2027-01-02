import { useId } from 'react'
import { Bot, MessageSquareText, UserRound } from 'lucide-react'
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
  requireComplete?: boolean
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
  requireComplete = true,
  disabled,
  error,
  onChange,
}: Props) {
  const id = useId()
  const raw = slot ? slot.question.authoringConfigJson : authoringConfigJson ?? ''
  const card = readPresentation(raw)
  const update = (changes: Partial<typeof card>) => onChange(mergePresentation(raw, changes))
  const roles = slot ? slot.roleplayRules : roleplayRules
  const archetype: QuestionArchetype = normalizeQuestionArchetype(
    archetypeCode ?? slot?.archetypeCode ?? slot?.question.archetypeCode,
  )
  const isRoleplay = archetype === 'AI_ROLEPLAY'
  const rolesRequired = requireComplete && (isRoleplay || Boolean(roles))
  const minCues = roles?.minCues ?? 0
  const maxCues = roles?.maxCues ?? 10
  const hasAudio = slot ? slotRequiresAudio(slot) : Boolean(requiresAudio)
  const studentRoleTooLong = (card.studentRole?.length ?? 0) > 150
  const examinerRoleTooLong = (card.examinerRole?.length ?? 0) > 150
  const studentRoleError = Boolean(
    error && ((rolesRequired && !card.studentRole?.trim()) || studentRoleTooLong),
  )
  const examinerRoleError = Boolean(
    error && ((rolesRequired && !card.examinerRole?.trim()) || examinerRoleTooLong),
  )
  const cues = card.cues ?? []
  const cueCount = cues.filter((cue) => cue.trim()).length
  const cueCountError = Boolean(
    error &&
      rolesRequired &&
      (cueCount < minCues ||
        cueCount > maxCues ||
        cues.some((cue) => !cue.trim() || cue.length > 300)),
  )
  const hasFieldError = studentRoleError || examinerRoleError || cueCountError
  const fieldClass = (invalid: boolean) =>
    `mt-1 w-full rounded-xl border bg-white px-3 py-2.5 text-sm font-normal text-[#0F2854] outline-none transition placeholder:text-[#6B829B] focus-visible:ring-2 focus-visible:ring-[#4988C4]/30 ${
      invalid
        ? 'border-rose-500 focus-visible:border-rose-600'
        : 'border-[#9EB7D2] hover:border-[#4988C4] focus-visible:border-[#1C4D8D]'
    }`
  const cueCountLabel = rolesRequired ? `${cueCount}/${maxCues} ý` : `${cueCount} ý đã nhập`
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
      className="space-y-4 rounded-2xl border border-[#c4d8ec] bg-white p-4 text-sm text-[#0F2854] shadow-sm sm:p-5"
    >
      <legend className="sr-only">Thiết lập tình huống hội thoại</legend>
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl bg-[#EAF5FC] px-3.5 py-3 sm:px-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#D7EBF8] text-[#1C4D8D]">
            <MessageSquareText className="size-4" aria-hidden="true" />
          </span>
          <div>
            <h3 className="font-bold">Thiết lập tình huống hội thoại</h3>
            <p className="mt-0.5 text-xs font-normal leading-5 text-[#476681]">
              Thông tin này sẽ hiển thị cho sinh viên khi làm câu hỏi.
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#b8d3e8] bg-white px-2.5 py-1 text-xs font-bold text-[#1C4D8D]">
          <Bot className="size-3.5" aria-hidden="true" />
          AI Roleplay
        </span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label htmlFor={`${id}-student-role`} className="block text-sm font-semibold">
          <span className="inline-flex items-center gap-1.5">
            <UserRound className="size-4 text-[#4C83B4]" aria-hidden="true" />
            Vai sinh viên{rolesRequired && <RequiredMark />}
          </span>
          <input
            id={`${id}-student-role`}
            aria-label="Vai sinh viên"
            className={fieldClass(studentRoleError)}
            maxLength={150}
            required={rolesRequired}
            aria-invalid={studentRoleError}
            aria-describedby={studentRoleError ? `${id}-student-error` : `${id}-student-hint`}
            placeholder="Ví dụ: Khách hàng đang tìm phòng nghỉ"
            value={card.studentRole ?? ''}
            onChange={(e) => update({ studentRole: e.target.value })}
          />
          {studentRoleError ? (
            <span id={`${id}-student-error`} className="mt-1 block text-xs font-semibold text-rose-700">
              {studentRoleTooLong
                ? 'Vai sinh viên tối đa 150 ký tự.'
                : 'Vui lòng nhập vai của sinh viên.'}
            </span>
          ) : (
            <span id={`${id}-student-hint`} className="mt-1 block text-xs font-normal text-[#607A94]">
              Mô tả ngắn vai mà sinh viên sẽ nhập.
            </span>
          )}
        </label>
        <label htmlFor={`${id}-examiner-role`} className="block text-sm font-semibold">
          <span className="inline-flex items-center gap-1.5">
            <Bot className="size-4 text-[#4C83B4]" aria-hidden="true" />
            Vai giám khảo AI{rolesRequired && <RequiredMark />}
          </span>
          <input
            id={`${id}-examiner-role`}
            aria-label="Vai giám khảo AI"
            className={fieldClass(examinerRoleError)}
            maxLength={150}
            required={rolesRequired}
            aria-invalid={examinerRoleError}
            aria-describedby={examinerRoleError ? `${id}-examiner-error` : `${id}-examiner-hint`}
            placeholder="Ví dụ: Nhân viên tư vấn thân thiện"
            value={card.examinerRole ?? ''}
            onChange={(e) => update({ examinerRole: e.target.value })}
          />
          {examinerRoleError ? (
            <span id={`${id}-examiner-error`} className="mt-1 block text-xs font-semibold text-rose-700">
              {examinerRoleTooLong
                ? 'Vai giám khảo AI tối đa 150 ký tự.'
                : 'Vui lòng nhập vai của giám khảo AI.'}
            </span>
          ) : (
            <span id={`${id}-examiner-hint`} className="mt-1 block text-xs font-normal text-[#607A94]">
              Mô tả vai và cách AI tương tác trong hội thoại.
            </span>
          )}
        </label>
      </div>
      <label htmlFor={`${id}-cues`} className="block text-sm font-semibold">
        <span className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5">
            <MessageSquareText className="size-4 text-[#4C83B4]" aria-hidden="true" />
            Gợi ý hội thoại{rolesRequired && minCues > 0 && <RequiredMark />}
          </span>
          <span
            aria-live="polite"
            className={`rounded-full px-2.5 py-1 text-xs font-bold ${
              cueCountError
                ? 'bg-rose-50 text-rose-700'
                : 'bg-[#EAF5FC] text-[#1C4D8D]'
            }`}
          >
            {cueCountLabel}
          </span>
        </span>
        <span className="mt-1 block text-xs font-normal leading-5 text-[#607A94]">
          Mỗi dòng là một gợi ý để dẫn dắt hội thoại. Dòng trống sẽ được bỏ qua.
          {(isRoleplay || roles) &&
            ` Yêu cầu từ ${minCues} đến ${maxCues} ý khi gửi duyệt; mỗi ý tối đa 300 ký tự.`}
        </span>
        <textarea
          id={`${id}-cues`}
          className={`${fieldClass(cueCountError)} min-h-28 resize-y leading-6`}
          rows={4}
          aria-invalid={cueCountError}
          aria-describedby={`${id}-cues-hint${cueCountError ? ` ${id}-cues-error` : ''}`}
          placeholder={'Hỏi về nhu cầu của khách hàng\nGợi ý một phương án phù hợp\nXác nhận thông tin trước khi kết thúc'}
          required={rolesRequired && minCues > 0}
          value={card.cues?.join('\n') ?? ''}
          onChange={(e) => update({ cues: e.target.value.split('\n') })}
        />
        <span id={`${id}-cues-hint`} className="mt-1 block text-xs font-normal text-[#607A94]">
          {roles ? `Tối đa 300 ký tự cho mỗi ý. Đã nhập ${cues.length} ý.` : 'Bạn có thể nhập nhiều ý, mỗi ý trên một dòng.'}
        </span>
        {cueCountError && (
          <span id={`${id}-cues-error`} className="mt-1 block text-xs font-semibold text-rose-700">
            Kiểm tra số gợi ý và giới hạn 300 ký tự mỗi ý.
          </span>
        )}
      </label>
      {error && !hasFieldError && (
        <p role="alert" className="text-rose-700">
          {error}
        </p>
      )}
    </fieldset>
  )
}
