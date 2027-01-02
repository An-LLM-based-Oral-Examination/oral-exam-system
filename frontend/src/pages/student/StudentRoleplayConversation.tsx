import { Bot, MessageSquareMore, UserRound } from 'lucide-react'
import { readPresentation } from '@/lib/paperPresentation'
import { ds } from '@/design/system'
import type { StudentOfficialExamQuestionScorecard } from '@/types/officialExam.types'

export function StudentRoleplayConversation({
  question,
}: {
  question: Pick<StudentOfficialExamQuestionScorecard, 'reviewConfigJson' | 'roleplayTurns' | 'studentTranscript'>
}) {
  const { studentRole, examinerRole } = readPresentation(question.reviewConfigJson)
  const turns = question.roleplayTurns ?? []
  const reply = (text?: string | null) => (
    <div>
      <p className="flex items-center gap-1.5 text-sm font-bold text-[#1C4D8D]">
        <UserRound className="size-4" aria-hidden="true" />
        Bạn{studentRole?.trim() && ' · ' + studentRole.trim()}
      </p>
      <p className="mt-1">{text?.trim() || 'Chưa ghi nhận nội dung trả lời của bạn.'}</p>
    </div>
  )
  return (
    <section
      aria-label="Hội thoại nhập vai"
      className="space-y-3 text-[15px] leading-relaxed font-medium wrap-anywhere whitespace-pre-wrap text-[#182230]"
    >
      <div className="flex flex-wrap items-center gap-2">
        <MessageSquareMore className="size-4 text-[#1C4D8D]" aria-hidden="true" />
        <h4 className="text-base font-bold text-[#0F2854]">Hội thoại nhập vai</h4>
        {turns.length > 0 && <span className={ds.infoChip}>{turns.length} lượt trao đổi</span>}
      </div>
      {reply(question.studentTranscript)}
      {turns.map((turn, index) => (
        <article key={turn.followUpIndex + '-' + index} className="space-y-3">
          <div>
            <p className="flex items-center gap-1.5 text-sm font-bold text-[#117560]">
              <Bot className="size-4" aria-hidden="true" />
              AI{examinerRole?.trim() && ' · ' + examinerRole.trim()}
            </p>
            <p className="mt-1">{turn.prompt?.trim() || 'Chưa có lời thoại của AI.'}</p>
          </div>
          {reply(turn.transcript)}
        </article>
      ))}
    </section>
  )
}
