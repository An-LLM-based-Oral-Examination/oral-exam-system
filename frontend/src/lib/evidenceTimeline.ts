import type { EvidenceTimelineMarker } from '@/types/officialExam.types'

export type TranscriptHighlightTone = 'rubric' | 'warning' | 'danger'

export interface TextMatchRange {
  start: number
  end: number
}

export interface RubricMarkerLookup {
  byId: Map<string, number>
  byName: Map<string, number>
}

export function formatTimelineTime(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0
  const mins = Math.floor(safe / 60)
  const secs = safe % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export function isEditableKeyboardTarget(target: EventTarget | null, isSpaceKey: boolean): boolean {
  if (!(target instanceof Element)) return false
  const tag = target.tagName.toUpperCase()
  if (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    tag === 'OPTION' ||
    tag === 'AUDIO' ||
    tag === 'VIDEO'
  ) {
    return true
  }
  const contentEditableAttr = target.getAttribute('contenteditable')
  const isContentEditable =
    'isContentEditable' in target && Boolean((target as HTMLElement).isContentEditable)
  if (
    isContentEditable ||
    contentEditableAttr === '' ||
    contentEditableAttr === 'true' ||
    contentEditableAttr === 'plaintext-only'
  ) {
    return true
  }
  if (
    target.closest(
      'input, textarea, select, audio, video, [role="slider"], [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="listbox"], [role="menu"], [role="option"], [role="menuitem"], [role="tab"], [role="tablist"]',
    )
  ) {
    return true
  }
  if (
    isSpaceKey &&
    (tag === 'BUTTON' ||
      tag === 'A' ||
      tag === 'SUMMARY' ||
      Boolean(
        target.closest(
          'button, a, summary, [role="button"], [role="tab"], [role="checkbox"], [role="radio"], [role="switch"], [role="menuitem"], [role="option"]',
        ),
      ))
  ) {
    return true
  }
  return false
}

export function resolveTranscriptHighlightTone(
  marker: EvidenceTimelineMarker | null,
): TranscriptHighlightTone {
  if (marker?.kind === 'ANTI_CHEAT') return 'danger'
  if (marker?.kind === 'SUSPICIOUS' || marker?.kind === 'SILENCE_GAP') return 'warning'
  return 'rubric'
}

export function normalizeCriterionId(criterionId: string | null | undefined): string {
  return criterionId?.trim().toLowerCase() ?? ''
}

export function scrollElementIntoViewNearest(element: Element | null | undefined): void {
  if (!element || typeof element.scrollIntoView !== 'function') return
  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  element.scrollIntoView({
    block: 'nearest',
    behavior: prefersReducedMotion ? 'auto' : 'smooth',
  })
}

export function buildRubricMarkerLookup(markers: EvidenceTimelineMarker[]): RubricMarkerLookup {
  const byId = new Map<string, number>()
  const byName = new Map<string, number>()
  markers.forEach((marker, idx) => {
    if (marker.kind !== 'RUBRIC_MATCH') return
    const normId = normalizeCriterionId(marker.criterionId)
    if (normId && !byId.has(normId)) {
      byId.set(normId, idx)
    }
    const normName = marker.criterionName?.trim().toLowerCase()
    if (normName && !byName.has(normName)) {
      byName.set(normName, idx)
    }
  })
  return { byId, byName }
}

function foldVietnameseChar(ch: string): string {
  if (ch === 'đ' || ch === 'Đ') return 'd'
  return ch
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

function buildNormalizedIndex(source: string): { text: string; map: number[] } {
  let text = ''
  const map: number[] = []
  let prevWasSpace = true

  for (let i = 0; i < source.length; i += 1) {
    const folded = foldVietnameseChar(source[i] ?? '')
    for (let j = 0; j < folded.length; j += 1) {
      const ch = folded[j] ?? ''
      if (/[a-z0-9]/.test(ch)) {
        text += ch
        map.push(i)
        prevWasSpace = false
      } else if (!prevWasSpace) {
        text += ' '
        map.push(i)
        prevWasSpace = true
      }
    }
  }

  while (text.endsWith(' ')) {
    text = text.slice(0, -1)
    map.pop()
  }

  return { text, map }
}

function extendPastCombiningMarks(text: string, endExclusive: number): number {
  let end = endExclusive
  while (end < text.length && /[\u0300-\u036f]/.test(text[end])) {
    end += 1
  }
  return end
}

export function findTranscriptHighlightRange(
  transcript: string,
  quote: string | null | undefined,
): TextMatchRange | null {
  const cleanQuote = quote?.trim().replace(/…+$/, '').trim()
  if (!transcript || !cleanQuote || cleanQuote.length < 3) return null

  const lowerTranscript = transcript.toLowerCase()
  const lowerQuote = cleanQuote.toLowerCase()
  const directIdx = lowerTranscript.indexOf(lowerQuote)
  if (directIdx >= 0) {
    return {
      start: directIdx,
      end: extendPastCombiningMarks(transcript, directIdx + cleanQuote.length),
    }
  }

  const normalizedTranscript = buildNormalizedIndex(transcript)
  const normalizedQuote = buildNormalizedIndex(cleanQuote).text
  if (!normalizedQuote || normalizedQuote.length < 3) return null

  const normIdx = normalizedTranscript.text.indexOf(normalizedQuote)
  if (normIdx >= 0) {
    const start = normalizedTranscript.map[normIdx]
    const lastIdx = normalizedTranscript.map[normIdx + normalizedQuote.length - 1]
    if (start !== undefined && lastIdx !== undefined) {
      return { start, end: extendPastCombiningMarks(transcript, lastIdx + 1) }
    }
  }

  const words = normalizedQuote.split(' ').filter((w) => w.length >= 1)
  if (words.length >= 5) {
    const prefix = words.slice(0, 5).join(' ')
    const prefixIdx = normalizedTranscript.text.indexOf(prefix)
    if (prefixIdx >= 0) {
      const start = normalizedTranscript.map[prefixIdx]
      const endPos = Math.min(
        normalizedTranscript.map.length - 1,
        prefixIdx + normalizedQuote.length - 1,
      )
      const end = normalizedTranscript.map[endPos]
      if (start !== undefined && end !== undefined && end >= start) {
        return { start, end: extendPastCombiningMarks(transcript, end + 1) }
      }
    }
  }

  return null
}
