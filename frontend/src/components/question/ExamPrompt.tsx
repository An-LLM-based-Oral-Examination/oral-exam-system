import { hasNumberedBlank, renderClozeFormattedContent } from '@/lib/archetypeExamFormatting'
import { RoleplayPrompt } from './RoleplayPrompt'
import { parseAuthoringConfig } from '@/lib/mf04V4Archetypes'

interface PromptProps {
  type?: string | null
  text?: string | null
  config?: string | null
}

export function ExamPrompt({ type, text, config }: PromptProps) {
  if (type === 'ORAL_CLOZE_READ_ALOUD' || (!type && hasNumberedBlank(text))) return <>{renderClozeFormattedContent(text)}</>
  if (type === 'TEXT_WRITING' && config) {
    const { minWords, maxWords } = parseAuthoringConfig(config)
    const limit = minWords && maxWords ? minWords + '–' + maxWords + ' từ'
      : minWords ? 'Tối thiểu ' + minWords + ' từ' : maxWords ? 'Tối đa ' + maxWords + ' từ' : null
    return <>{text}{limit && <span className="ml-1 text-sm font-semibold text-[#365579]">({limit})</span>}</>
  }
  if (type === 'ORAL_REPRODUCTION' || type === 'AUDIO_PROMPT_ORAL') {
    return <span className="block border-l-2 border-[#94BDE6] pl-3">
      <span className="mb-1 block text-xs font-bold text-[#365579]">
        {type === 'ORAL_REPRODUCTION' ? 'Trình bày lại nội dung' : 'Nghe và trả lời'}
      </span>
      {text}
    </span>
  }
  if (type === 'AI_ROLEPLAY') return <RoleplayPrompt text={text} config={config} />
  return <>{text}</>
}
