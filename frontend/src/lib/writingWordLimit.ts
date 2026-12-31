import { countWords, parseAuthoringConfig } from './mf04V4Archetypes'

export function writingWordLimit(text: string, config?: string | null) {
  const { minWords: min } = parseAuthoringConfig(config)
  const count = countWords(text)
  const target = min ?? null
  const warning = min && count < min ? `Còn thiếu ${min - count} từ.` : ''
  return { count, target, warning }
}
