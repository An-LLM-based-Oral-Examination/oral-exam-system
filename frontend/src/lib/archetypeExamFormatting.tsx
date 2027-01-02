import { Fragment, type ReactNode } from 'react'
import { normalizeQuestionArchetype } from '@/lib/mf04V4Archetypes'
import { renderTtsFormattedPrompt } from '@/lib/ttsPromptFormat'
import type { QuestionArchetype } from '@/types/mf04V3.types'

export function hasNumberedBlank(text?: string | null) {
  return /\[[1-9]\d?:[A-Za-z'-]*_+\]/.test(text ?? '')
}

export function hasClozeBlank(text?: string | null) {
  return Boolean(text?.match(CLOZE_BLANK_PATTERN))
}

const CLOZE_BLANK_PATTERN =
  /(\[[1-9]\d?:[A-Za-z'-]*_+\]|\(\d+\)\s*[A-Za-zÀ-ỹ]*(?:\s*_)+[A-Za-zÀ-ỹ]*|[A-Za-zÀ-ỹ]+(?:\s*_){2,}[A-Za-zÀ-ỹ]*|_(?:\s*_){2,})/g

const CUE_CARD_LABEL_PATTERN =
  /^([A-Za-zÀ-ỹ][A-Za-zÀ-ỹ0-9\s/()&-]{1,36}):\s+(.+)$/

/**
 * Định dạng đoạn văn điền khuyết (Part 1 - ORAL_CLOZE_READ_ALOUD) bằng React elements thuần:
 * - Bọc các vị trí khuyết như `(1) cus _ _ _ _`, `(2) _____`, `ser_ _ _` thành chip monospace dễ nhìn khi đọc to.
 * - Văn bản thường vẫn chạy qua `renderTtsFormattedPrompt` để giữ cú pháp nhấn giọng an toàn XSS.
 */
export function renderClozeFormattedContent(content?: string | null): ReactNode {
  if (!content) return content ?? ''
  const nodes: ReactNode[] = []
  let lastIndex = 0
  let matchIndex = 0

  CLOZE_BLANK_PATTERN.lastIndex = 0
  let match = CLOZE_BLANK_PATTERN.exec(content)
  while (match !== null) {
    const start = match.index
    const matchedText = match[0]
    if (start > lastIndex) {
      const prefix = content.slice(lastIndex, start)
      nodes.push(
        <Fragment key={`cloze-text-${matchIndex}`}>
          {renderTtsFormattedPrompt(prefix)}
        </Fragment>,
      )
    }
    nodes.push(
      <span
        key={`cloze-blank-${matchIndex}`}
        data-cloze-blank="true"
        className="mx-0.5 inline-flex items-baseline rounded-md border border-[#d6b36a] bg-[#fff8e6] px-1.5 py-0.5 font-mono text-[13px] font-bold tracking-wider text-[#7a4b06]"
      >
        {matchedText.trim().replace(/^\[(\d+):([^\]]+)\]$/, '($1) $2')}
      </span>,
    )
    lastIndex = start + matchedText.length
    matchIndex += 1
    match = CLOZE_BLANK_PATTERN.exec(content)
  }

  if (lastIndex === 0) {
    return renderTtsFormattedPrompt(content)
  }

  if (lastIndex < content.length) {
    nodes.push(
      <Fragment key="cloze-tail">
        {renderTtsFormattedPrompt(content.slice(lastIndex))}
      </Fragment>,
    )
  }

  return nodes
}

export interface RoleplayCueCardItem {
  label: string | null
  text: string
  isBullet: boolean
}

export interface ParsedRoleplayCueCard {
  heading: string | null
  entries: RoleplayCueCardItem[]
}

export function parseRoleplayCueCard(content?: string | null): ParsedRoleplayCueCard {
  if (!content || !content.trim()) {
    return { heading: null, entries: [] }
  }
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  if (lines.length === 0) {
    return { heading: null, entries: [] }
  }

  let heading: string | null = null
  const entries: RoleplayCueCardItem[] = []

  lines.forEach((rawLine, index) => {
    const isBullet = /^[-•*]\s+/.test(rawLine)
    const stripped = isBullet ? rawLine.replace(/^[-•*]\s+/, '').trim() : rawLine
    const labelMatch = CUE_CARD_LABEL_PATTERN.exec(stripped)
    if (labelMatch) {
      entries.push({
        label: labelMatch[1].trim(),
        text: labelMatch[2].trim(),
        isBullet,
      })
      return
    }
    if (index === 0 && !isBullet && lines.length > 1) {
      heading = stripped
      return
    }
    entries.push({
      label: null,
      text: stripped,
      isBullet,
    })
  })

  return { heading, entries }
}

export function isGuidedSpecialOralArchetype(archetype?: QuestionArchetype | null): boolean {
  const normalized = normalizeQuestionArchetype(archetype)
  return (
    normalized === 'ORAL_CLOZE_READ_ALOUD' ||
    normalized === 'ORAL_REPRODUCTION' ||
    normalized === 'AI_ROLEPLAY'
  )
}
