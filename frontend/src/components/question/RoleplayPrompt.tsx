import { parseRoleplayCueCard } from '@/lib/archetypeExamFormatting'
import { readPresentation } from '@/lib/paperPresentation'
import { Bot, UserRound } from 'lucide-react'

export function RoleplayPrompt({
  text,
  config,
  studentView = false,
}: {
  text?: string | null
  config?: string | null
  studentView?: boolean
}) {
  const { heading, entries } = parseRoleplayCueCard(text)
  const card = readPresentation(config)
  let student = card.studentRole?.trim()
  let examiner = card.examinerRole?.trim()
  const tasks = new Set<string>()
  const context = heading ? [heading] : []
  for (const entry of entries) {
    const label = entry.label?.toLowerCase()
    const line = entry.text.trim()
    if (
      label &&
      /^(vai sinh viên|vai của bạn|student role|your role|candidate role)$/.test(label)
    ) {
      student ||= line
      if (student === line) continue
    }
    if (label && /^(vai giám khảo ai|vai của ai|examiner role|ai role)$/.test(label)) {
      examiner ||= line
      if (examiner === line) continue
    }
    if (label && /^(situation|scenario|context|tình huống|bối cảnh)$/.test(label)) {
      context.push(line)
    } else if (label && /^(task|your task|nhiệm vụ|cue|gợi ý)$/.test(label)) {
      tasks.add(line)
    } else if (entry.isBullet && card.cues?.some((cue) => cue.trim() === line)) {
      tasks.add(line)
    } else {
      context.push((entry.isBullet ? '• ' : '') + (entry.label ? entry.label + ': ' : '') + line)
    }
  }
  for (const cue of card.cues ?? []) {
    if (cue.trim() && !context.includes(cue.trim())) tasks.add(cue.trim())
  }
  return (
    <div className="space-y-3 text-sm font-medium wrap-anywhere whitespace-normal text-[#142B48]">
      {!!context.length && (
        <div>
          <h4 className="font-bold text-[#1C4D8D]">Tình huống</h4>
          <p className="mt-1 text-base font-semibold whitespace-pre-line">{context.join('\n')}</p>
        </div>
      )}
      {(student || examiner) && (
        <div className="flex flex-wrap gap-2">
          {student && (
            <div className="flex min-w-0 flex-[1_1_12rem] items-center gap-2 rounded-xl border border-[#B7CBE0] bg-[#F4FAFF] px-3 py-2">
              <UserRound className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
              <div>
                <span className="text-xs font-semibold text-[#365579]">
                  {studentView ? 'Vai của bạn' : 'Vai sinh viên'}
                </span>
                <strong className="block">{student}</strong>
              </div>
            </div>
          )}
          {examiner && (
            <div className="flex min-w-0 flex-[1_1_12rem] items-center gap-2 rounded-xl border border-[#B3E2D5] bg-[#F1FBF7] px-3 py-2">
              <Bot className="size-4 shrink-0 text-[#117560]" aria-hidden="true" />
              <div>
                <span className="text-xs font-semibold text-[#117560]">Vai của AI</span>
                <strong className="block">{examiner}</strong>
              </div>
            </div>
          )}
        </div>
      )}
      {!!tasks.size && (
        <div>
          <h4 className="font-bold text-[#1C4D8D]">
            {studentView ? 'Nhiệm vụ của bạn' : 'Nhiệm vụ của sinh viên'}
          </h4>
          <ol className="mt-1 list-decimal space-y-1 pl-5 marker:font-semibold marker:text-[#1C4D8D]">
            {[...tasks].map((task) => (
              <li key={task}>{task}</li>
            ))}
          </ol>
        </div>
      )}
    </div>
  )
}
